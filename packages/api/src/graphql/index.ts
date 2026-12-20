import type { Application } from "express";
import { ApolloServer } from "@apollo/server";
import { expressMiddleware } from "@as-integrations/express5";
import { ApolloServerPluginDrainHttpServer } from "@apollo/server/plugin/drainHttpServer";
import type { Server } from "http";
import { createServer } from "http";
import type { ServerOptions } from "ws";
import { WebSocketServer } from "ws";
import { useServer } from "graphql-ws/use/ws";
import cors from "cors";
import { json } from "express";
import type { GraphQLSchema } from "graphql";
import type { Context } from "./pothos/builder.js";
import { postHog } from "../utils/posthog.js";
import { resolveRequestAuth } from "../auth/session.js";
import { authConfig } from "../auth/config.js";

export async function applyApollo(
  app: Application,
  schema: GraphQLSchema,
): Promise<{ httpServer: Server; stop: () => Promise<void> }> {
  const trustedOrigins = new Set(authConfig.trustedOrigins);

  const httpServer = createServer(app);

  const wsConfig: ServerOptions = {
    path: "/graphql",
  };
  wsConfig.server = httpServer;

  const wsServer = new WebSocketServer(wsConfig, () =>
    console.log("Websocket server started"),
  );

  const serverCleanup = useServer(
    {
      schema,
      onConnect: (ctx) => {
        const origin = ctx.extra.request.headers.origin;
        return typeof origin === "string" && trustedOrigins.has(origin);
      },
      context: async (ctx): Promise<Context> => {
        const requestAuth = await resolveRequestAuth(ctx.extra.request.headers);
        return {
          auth: requestAuth,
          user: requestAuth?.user ?? null,
        };
      },
    },
    wsServer,
  );

  const apolloServer = new ApolloServer<Context>({
    schema,
    // The entrypoint also handles nodemon's SIGUSR2 and drains both transports.
    stopOnTerminationSignals: false,
    plugins: [
      // Proper shutdown for the HTTP server.
      ApolloServerPluginDrainHttpServer({ httpServer }),

      // Proper shutdown for the WebSocket server.
      {
        async serverWillStart() {
          return {
            async drainServer() {
              await serverCleanup.dispose();
            },
          };
        },
      },

      // Telemetry
      {
        async requestDidStart() {
          return {
            async didResolveOperation(requestContext) {
              const { operation } = requestContext;
              if (operation) {
                operation?.selectionSet?.selections?.forEach((element) => {
                  if (element.kind !== "Field") return;
                  try {
                    postHog?.capture({
                      distinctId:
                        requestContext.contextValue?.user?.id.toString() ??
                        "unknown",
                      event: `graphql ${operation.operation} requested`,
                      properties: {
                        operationType: operation.operation,
                        operationName: operation.name?.value ?? undefined,
                        operationField: element.name.value,
                      },
                    });
                  } catch (error) {
                    console.error("Error capturing PostHog event:", error);
                  }
                });
              }
            },
          };
        },
        async unexpectedErrorProcessingRequest({ requestContext, error }) {
          console.error("Unexpected error in GraphQL request:", error);
          postHog?.captureException(
            error,
            requestContext.contextValue?.user?.id.toString() ?? "unknown",
            {
              properties: {
                operationName: requestContext.request?.operationName,
                query: requestContext.request?.query,
                variables: requestContext.request?.variables,
              },
            },
          );
        },
      },
    ],
    cache: "bounded",
  });

  await apolloServer.start();

  app.use(
    "/graphql",
    cors<cors.CorsRequest>({
      origin: [...authConfig.trustedOrigins],
      credentials: true,
    }),
    json(),
    expressMiddleware(apolloServer, {
      context: async ({ req }): Promise<Context> => ({
        auth: req.auth,
        user: req.auth?.user ?? null,
        req,
      }),
    }),
  );

  return { httpServer, stop: () => apolloServer.stop() };
}

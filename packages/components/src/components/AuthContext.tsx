"use client";
import type { ReactNode } from "react";
import { createContext, useEffect, useContext, useRef } from "react";
import { useQuery } from "@apollo/client/react";
import { graphql } from "../gql";
import type { CurrentUserQuery } from "../gql/graphql";
import { useRouter } from "next/navigation";
import React from "react";
import { authClient } from "../utils/auth";
import { resetPostHog, withPostHog } from "../utils/telemetry";

interface AuthContextProps {
  /**
   * Set this value if redirect is needed when authorized.
   * Redirection happens only when visitor is not authorized by default.
   */
  authRedirect?: string;
  noRedirect?: boolean;
  children?: ReactNode;
}

const CURRENT_USER_QUERY = graphql(`
  query CurrentUser {
    currentUser {
      id
      username
      displayName
      role
      creationDate
      emailMD5
    }
  }
`);

type QueriedUser = NonNullable<CurrentUserQuery["currentUser"]>;

type UserContextType = {
  user?: QueriedUser;
  session: typeof authClient.$Infer.Session | null;
};

const AuthContextReact = createContext<UserContextType>({ session: null });

export function AuthContext({
  authRedirect,
  children,
  noRedirect,
}: AuthContextProps) {
  const {
    data: session,
    error: sessionError,
    isPending,
  } = authClient.useSession();
  const previousUserId = useRef(session?.user.id);
  const { loading, error, data, observable } = useQuery(CURRENT_USER_QUERY, {
    skip: !session,
    // CurrentUser has no variables to distinguish one session from the next.
    fetchPolicy: "no-cache",
    context: { queryDeduplication: false },
  });
  const user =
    session && !loading && data?.currentUser?.id === Number(session.user.id)
      ? data.currentUser
      : undefined;

  const router = useRouter();

  useEffect(() => {
    const previous = previousUserId.current;
    previousUserId.current = session?.user.id;
    if (previous && previous !== session?.user.id) resetPostHog();
    if (previous && session && previous !== session.user.id) {
      // A direct account switch never toggles skip. Unlike refetch,
      // reobserve replaces any outstanding lookup for the previous user.
      void observable.reobserve().catch((error: unknown) => {
        console.error("Error refreshing current user", error);
      });
      return;
    }
    if (noRedirect) return;

    const needAuth = !authRedirect;
    if (isPending || (session && loading)) return;
    if (sessionError || (session && error)) {
      console.error("Check auth error", sessionError ?? error);
      return;
    }
    if (user && !needAuth) {
      router?.push(authRedirect);
    } else if (!user && needAuth) {
      router?.push("/login");
    }
  }, [
    loading,
    error,
    user,
    observable,
    session,
    sessionError,
    isPending,
    noRedirect,
    authRedirect,
    router,
  ]);

  useEffect(() => {
    if (!user) return;
    let active = true;
    withPostHog((postHog) => {
      if (!active) return;
      postHog.identify(`${user.id}`, {
        username: user.username,
        displayName: user.displayName,
        role: user.role,
        creationDate: user.creationDate,
        emailMD5: user.emailMD5,
      });
    });
    return () => {
      active = false;
    };
  }, [user]);

  const value = {
    user,
    session: session ?? null,
  };

  return (
    <AuthContextReact.Provider value={value}>
      {children}
    </AuthContextReact.Provider>
  );
}

export const useAuthContext = () => useContext(AuthContextReact);
export const AuthContextConsumer = AuthContextReact.Consumer;

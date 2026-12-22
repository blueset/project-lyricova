import type { AxiosRequestConfig } from "axios";

export default {
  responseType: "text",
  transformResponse: [
    (resp: string) => {
      const match = /^[a-z_$][\w$]*\s*\((.*)\)\s*;?$/is.exec(resp.trim());
      if (!match) throw new SyntaxError("Invalid JSONP response");
      return JSON.parse(match[1]);
    },
  ],
} as Partial<AxiosRequestConfig>;

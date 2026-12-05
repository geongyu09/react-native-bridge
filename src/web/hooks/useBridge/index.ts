"use client";

import getBridge from "../../core";
import useHandshake, { type UseHandshakeOptions } from "../useHandshake";

interface RequestProps<ReqBody = unknown, ResBody = unknown> {
  requestMessage: ReqBody;
  responseCallback?: (resMessage: ResBody) => void;
  onErrorCallback?: (error: Error) => void;
  timeout?: number;
}

const useBridge = <ReqBody = unknown, ResBody = unknown>(
  options: UseHandshakeOptions = {},
) => {
  const Bridge = getBridge();
  const { isReady } = useHandshake(options);

  const request = ({
    requestMessage,
    responseCallback,
    onErrorCallback,
    timeout,
  }: RequestProps<ReqBody, ResBody>) => {
    try {
      if (typeof window === "undefined") return;

      Bridge.request<ReqBody, ResBody>(
        requestMessage,
        {
          onResponse: ({ body }) => {
            try {
              if (responseCallback && body != null) responseCallback(body);
            } catch (error) {
              if (onErrorCallback) onErrorCallback(error as Error);
            }
          },
          onError: onErrorCallback,
        },
        { timeout },
      );
    } catch (error) {
      console.error("Error in useBridge request", error);
    }
  };

  return { request, isReady };
};

export default useBridge;

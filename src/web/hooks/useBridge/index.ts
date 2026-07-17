"use client";

import BRIDGE from "../../constants";
import getBridge from "../../core";
import useHandshake, { type UseHandshakeOptions } from "../useHandshake";

interface RequestProps<ReqBody = unknown, ResBody = unknown> {
  requestMessage: ReqBody;
  responseCallback?: (resMessage: ResBody) => void;
  onErrorCallback?: (error: Error) => void;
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
  }: RequestProps<ReqBody, ResBody>) => {
    try {
      if (typeof window === "undefined") return;

      Bridge.createMessage({
        ack: BRIDGE.BLANK,
        body: requestMessage,
      }).send<ResBody>(({ body }) => {
        try {
          if (responseCallback && body) return responseCallback(body);
          //TODO: 현재 에러가 콜백 실행에 대한 에러이므로, 실제로 브리지 과정에서 발생한 에러에 대한 처리 로직으로 수정 필요
        } catch (error) {
          if (onErrorCallback) onErrorCallback(error as Error);
        }
      });
    } catch (error) {
      console.error("Error in useBridge request", error);
    }
  };

  return { request, isReady };
};

export default useBridge;

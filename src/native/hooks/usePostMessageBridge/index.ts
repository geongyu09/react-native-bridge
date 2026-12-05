import { getConnection } from "@/native/core/index";
import { useRef } from "react";
import WebView from "react-native-webview";

interface PostMessageProps<MessageType, ResponseType> {
  message: MessageType;
  onResponse?: (response: ResponseType) => void;
  onError?: (error: Error) => void;
  timeout?: number;
}

const usePostMessageBridge = <ReqType, ResponseType>() => {
  const ref = useRef<WebView | null>(null);

  const postMessage = ({
    message,
    onResponse,
    onError,
    timeout,
  }: PostMessageProps<ReqType, ResponseType>) => {
    if (!ref.current) {
      console.warn("[usePostMessageBridge] WebView ref is not available");
      return;
    }

    try {
      getConnection(ref).request(
        message,
        {
          // 기존 사용처가 body가 아니라 응답 패킷 전체를 받으므로 그대로 넘긴다.
          onResponse: onResponse as (packet: unknown) => void,
          onError,
        },
        { timeout },
      );
    } catch (error) {
      console.error("[usePostMessageBridge] Failed to send message:", error);
    }
  };

  return {
    ref,
    postMessage,
  };
};

export default usePostMessageBridge;

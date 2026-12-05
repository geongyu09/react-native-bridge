import { getConnection } from "@native/core/index";
import { ComponentProps, Ref, useEffect, useRef, useState } from "react";
import WebView from "react-native-webview";

interface WebViewWithBridgeProps<ReqMessage, ResMessage> extends Omit<
  ComponentProps<typeof WebView>,
  "onMessage"
> {
  onBridgeMessage?:
    | ((reqMessage: ReqMessage) => ResMessage | void)
    | ((reqMessage: ReqMessage) => Promise<ResMessage | void>);
  onReadyToMessage?: () => void;
  middleware?: (message: ReqMessage) => void;
  ref?: Ref<WebView>;
  strictMode?: boolean;
}

const WebviewWithBridge = <ReqMessage, ResMessage>({
  onBridgeMessage,
  onReadyToMessage,
  middleware,
  ref,
  strictMode = true,
  ...props
}: WebViewWithBridgeProps<ReqMessage, ResMessage>) => {
  const [isReady, setIsReady] = useState(false);
  const internalRef = useRef<WebView>(null);
  const webViewRef = ref ? (ref as React.RefObject<WebView>) : internalRef;
  const connection = getConnection(webViewRef);

  useEffect(() => {
    if (isReady) onReadyToMessage?.();
  }, [isReady, onReadyToMessage]);

  useEffect(() => {
    const unsubscribe = connection.subscribe((state) =>
      setIsReady(state === "open"),
    );
    setIsReady(connection.isOpen());
    return unsubscribe;
  }, [connection]);

  useEffect(
    () =>
      connection.onRequest(async (body: ReqMessage) => {
        middleware?.(body);
        if (!onBridgeMessage)
          throw new Error("onBridgeMessage가 등록되지 않았습니다.");

        const response = await onBridgeMessage(body);
        if (!response) {
          const errorMessage =
            "전달받은 브리지에 대한 응답이 없습니다. onBridgeMessage를 확인해주세요.\n" +
            `전달 받은 브리지 : ${JSON.stringify(body)}`;
          if (strictMode) throw new Error(errorMessage);
          console.warn(errorMessage);
        }
        return response;
      }),
    [connection, onBridgeMessage, middleware, strictMode],
  );

  return (
    <WebView
      ref={webViewRef}
      onMessage={(event) => connection.receive(event.nativeEvent.data)}
      {...props}
    />
  );
};

export default WebviewWithBridge;

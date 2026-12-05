import { BridgeConnection } from "../../shared/BridgeConnection";
import { inspector } from "../debug/inspector";

let Bridge: BridgeConnection | null = null;

const getBridge = (): BridgeConnection => {
  if (typeof window === "undefined") {
    return new BridgeConnection("web", { post: () => false }, inspector.report);
  }

  if (!Bridge) {
    const bridge = new BridgeConnection(
      "web",
      {
        post: (raw) => {
          if (!window.ReactNativeWebView) return false;
          window.ReactNativeWebView.postMessage(raw);
          return true;
        },
      },
      inspector.report,
    );

    // Android는 document, iOS는 window로 메시지가 오며, 양쪽으로 같은 메시지가 와도 코어가 중복을 거른다.
    const onMessage = (event: Event) =>
      bridge.receive((event as MessageEvent).data);
    window.addEventListener("message", onMessage);
    document.addEventListener("message", onMessage);

    Bridge = bridge;
  }

  return Bridge;
};

export default getBridge;

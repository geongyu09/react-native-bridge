import { BridgeConnection } from "@/shared/BridgeConnection";
import { inspector } from "@native/debug/inspector";
import type WebView from "react-native-webview";

const connections = new WeakMap<
  React.RefObject<WebView | null>,
  BridgeConnection
>();

export const getConnection = (
  ref: React.RefObject<WebView | null>,
): BridgeConnection => {
  let connection = connections.get(ref);
  if (!connection) {
    connection = new BridgeConnection(
      "native",
      {
        post: (raw) => {
          if (!ref.current) return false;
          ref.current.postMessage(raw);
          return true;
        },
      },
      inspector.report,
    );
    connections.set(ref, connection);
  }
  return connection;
};

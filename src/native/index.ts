import type WebView from "react-native-webview";

import { getConnection } from "./core";

export { default as WebviewWithBridge } from "./components/WebviewWithBridge";
export { default as usePostMessageBridge } from "./hooks/usePostMessageBridge";

export const getBridgeSnapshot = (ref: React.RefObject<WebView | null>) =>
  getConnection(ref).snapshot();
export { BridgeError } from "@/shared/BridgeConnection";
export type { BridgeErrorCode } from "@/shared/BridgeConnection";

export {
  enableBridgeDebug,
  disableBridgeDebug,
  onBridgeEvent,
} from "./debug/inspector";
export type {
  BridgeEvent,
  BridgeEventKind,
  BridgeEventListener,
  BridgeDebugOptions,
  BridgeSide,
  BridgeDirection,
} from "./debug/inspector";

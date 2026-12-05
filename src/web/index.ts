import getBridge from "./core";

export { default as BridgeRequestListener } from "./components/BridgeRequestListener";
export { default as useBridge } from "./hooks/useBridge";

export const getBridgeSnapshot = () => getBridge().snapshot();

export { BridgeError } from "../shared/BridgeConnection";
export type { BridgeErrorCode } from "../shared/BridgeConnection";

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

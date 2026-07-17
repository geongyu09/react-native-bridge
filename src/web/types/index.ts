declare global {
  interface Window {
    ReactNativeWebView?: {
      postMessage(message: string): void;
    };
  }
  interface Document {
    ReactNativeWebView?: {
      postMessage(message: string): void;
    };
  }
}

export type Flag = 0 | 1;

export interface WebviewHandshake {
  _id: string;
  ack: string | null;
  flag: {
    syn: Flag;
  };
}

export interface WebviewBridgeMessage<Body = unknown> extends WebviewHandshake {
  body?: Body;
}

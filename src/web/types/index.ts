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
    /** 1이면 수신 확인 전용 메시지 */
    ack?: Flag;
  };
  /** SYN, SYN-ACK에만 담는 프로토콜 버전 */
  v?: number;
}

export interface WebviewBridgeMessage<Body = unknown> extends WebviewHandshake {
  body?: Body;
  /** 요청을 처리하다 실패했을 때 응답에 담긴다 */
  error?: { message: string };
}

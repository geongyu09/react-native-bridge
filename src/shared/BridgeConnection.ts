/**
 * 웹과 앱이 함께 쓰는 브리지 연결 코어.
 *
 * 핸드셰이크, 수신 확인, 재전송, 중복 검사, 응답 기한, 연결 종료를 담당한다.
 * 전송 수단(transport)과 관찰 이벤트 수신자(onEvent)는 밖에서 주입한다.
 *
 * `node --experimental-strip-types`로 직접 실행하는 테스트를 위해 import 없이 한 파일로 둔다.
 */

export type Flag = 0 | 1;

export interface BridgePacket<Body = unknown> {
  _id: string;
  /** 대상 메시지의 _id. 새 요청과 SYN은 null */
  ack: string | null;
  /** flag.ack = 1 이면 수신 확인 전용 메시지 */
  flag: { syn: Flag; ack?: Flag };
  body?: Body;
  /** 요청을 처리하다 실패했을 때 응답에 담는다 (v2) */
  error?: { message: string };
  /** SYN, SYN-ACK에만 담는 프로토콜 버전 */
  v?: number;
}

export type BridgeSide = "web" | "native";
export type ConnectionState = "closed" | "handshaking" | "open";

export type BridgeErrorCode =
  /** open 상태가 아닐 때 요청을 보냄 */
  | "NOT_CONNECTED"
  /** 재전송을 다 해도 수신 확인이 없음. 상대가 실행하지 않았다는 보장은 아니다 */
  | "DELIVERY_FAILED"
  /** 기한 안에 응답이 없음. 상대의 처리 결과는 알 수 없다 */
  | "RESPONSE_TIMEOUT"
  /** 응답을 기다리는 중에 연결이 종료됨 */
  | "CONNECTION_CLOSED"
  /** 상대의 요청 핸들러가 실패함 */
  | "HANDLER_ERROR";

export class BridgeError extends Error {
  code: BridgeErrorCode;
  requestId: string;

  constructor(code: BridgeErrorCode, message: string, requestId: string) {
    super(message);
    this.name = "BridgeError";
    this.code = code;
    this.requestId = requestId;
  }
}

export type BridgeCoreEvent =
  | { type: "packet"; direction: "in" | "out"; packet: BridgePacket }
  | {
      type:
        | "retransmit"
        | "duplicate"
        | "late"
        | "delivery:failed"
        | "request:timeout"
        | "drop:no-transport"
        | "drop:not-open"
        | "drop:malformed";
      packet: BridgePacket;
      /** retransmit: 몇 번째 전송인지 */
      attempt?: number;
    }
  | { type: "connection:open"; peerVersion: 1 | 2 }
  | { type: "connection:close"; reason: string };

export interface BridgeTransport {
  /** 전송을 시도했으면 true, 전송 수단이 없으면 false */
  post(raw: string): boolean;
}

export interface RequestHandlers<ResBody = unknown> {
  onResponse?: (packet: BridgePacket<ResBody>) => void;
  onError?: (error: BridgeError) => void;
}

export interface RequestOptions {
  /** 응답 기한(ms). 지정하지 않으면 기한 없이 기다린다 */
  timeout?: number;
}

export interface ConnectOptions {
  interval?: number;
  maxRetry?: number;
  onError?: (error: Error) => void;
}

// 사용자 핸들러가 body 타입을 자유롭게 정할 수 있도록 any로 둔다.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type RequestHandler = (body: any, packet: BridgePacket) => unknown;

export const PROTOCOL_VERSION = 2;
/** 수신 확인을 기다리는 시간(ms) */
export const ACK_TIMEOUT = 1000;
/** 같은 메시지를 보내는 최대 횟수 */
export const MAX_SEND = 3;
/** 받은 메시지 _id를 기억하는 시간(ms). 재전송 구간(ACK_TIMEOUT * MAX_SEND)보다 길어야 한다 */
export const SEEN_TTL = 10000;

type Timer = ReturnType<typeof setTimeout>;

interface Pending extends RequestHandlers {
  kind: "request" | "response";
  packet: BridgePacket;
  attempts: number;
  delivered: boolean;
  sentAt: number;
  ackTimer?: Timer;
  deadlineTimer?: Timer;
}

let idCounter = 0;
// 난수는 페이지가 다시 로드된 뒤의 _id가 이전 페이지의 _id와 겹치지 않게 한다.
const newId = () => `${Math.random().toString(36).slice(2)}-${idCounter++}`;

export class BridgeConnection {
  private side: BridgeSide;
  private transport: BridgeTransport;
  private onEvent?: (event: BridgeCoreEvent) => void;

  private state: ConnectionState = "closed";
  private peerVersion: 1 | 2 = 1;
  /** 연결이 종료될 때마다 증가한다. 이전 연결에서 시작한 비동기 핸들러의 응답을 버리는 데 쓴다 */
  private epoch = 0;
  private pending = new Map<string, Pending>();
  private seen = new Map<string, number>();
  private listeners = new Set<(state: ConnectionState) => void>();
  private requestHandler: RequestHandler | null = null;

  /** web: 내가 보낸 SYN의 _id, native: 마지막으로 받은 SYN의 _id */
  private synId: string | null = null;
  /** native: 마지막으로 보낸 SYN-ACK */
  private synAck: BridgePacket | null = null;
  private handshakeTimer: Timer | null = null;
  private handshakeErrorCallbacks = new Set<(error: Error) => void>();

  constructor(
    side: BridgeSide,
    transport: BridgeTransport,
    onEvent?: (event: BridgeCoreEvent) => void,
  ) {
    this.side = side;
    this.transport = transport;
    this.onEvent = onEvent;
  }

  /** 지금 요청을 보낼 수 있는 상태인지 알려준다. open이 아닐 때 보낸 요청은 NOT_CONNECTED로 실패한다 */
  public isOpen = () => this.state === "open";

  public subscribe = (listener: (state: ConnectionState) => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** 요청 핸들러를 등록한다. 반환값이 응답 body가 되고, 예외와 reject는 에러 응답이 된다 */
  public onRequest = (handler: RequestHandler) => {
    this.requestHandler = handler;
    return () => {
      if (this.requestHandler === handler) this.requestHandler = null;
    };
  };

  public snapshot = () => {
    const now = Date.now();
    return {
      side: this.side,
      state: this.state,
      peerVersion: this.peerVersion,
      pending: [...this.pending.values()].map((entry) => ({
        id: entry.packet._id,
        kind: entry.kind,
        attempts: entry.attempts,
        delivered: entry.delivered,
        ageMs: now - entry.sentAt,
      })),
      seenSize: this.seen.size,
    };
  };

  /**
   * 웹 전용: SYN을 보내 핸드셰이크를 시작한다. 이미 진행 중이거나 연결됐으면 다시 시작하지 않는다.
   * 반환한 함수를 호출하면 onError 등록만 해제되고, 핸드셰이크는 계속 진행된다.
   */
  public connect = ({
    interval = 1000,
    maxRetry = 3,
    onError,
  }: ConnectOptions = {}) => {
    const forget = () => {
      if (onError) this.handshakeErrorCallbacks.delete(onError);
    };
    if (this.side !== "web" || this.state === "open") return forget;
    if (onError) this.handshakeErrorCallbacks.add(onError);
    if (this.state === "handshaking") return forget;

    this.setState("handshaking");
    // 재시도에도 같은 _id를 써야 앱이 재전송과 페이지 재시작을 구분할 수 있다.
    const syn: BridgePacket = {
      _id: newId(),
      ack: null,
      flag: { syn: 1 },
      v: PROTOCOL_VERSION,
    };
    this.synId = syn._id;

    let attempt = 0;
    const trySyn = () => {
      attempt += 1;
      this.post(syn);
      this.handshakeTimer = setTimeout(() => {
        if (attempt < maxRetry) return trySyn();

        // synId는 지우지 않는다. 포기한 뒤에 도착한 SYN-ACK도 받아들인다.
        this.handshakeTimer = null;
        this.setState("closed");
        const error = new Error(
          `웹뷰 핸드쉐이크가 ${maxRetry}회 시도 후에도 완료되지 않았습니다.`,
        );
        const callbacks = [...this.handshakeErrorCallbacks];
        this.handshakeErrorCallbacks.clear();
        callbacks.forEach((callback) => callback(error));
      }, interval);
    };
    trySyn();
    return forget;
  };

  /** 요청을 보낸다. 결과는 handlers로 한 번만 전달된다. 반환값은 요청의 _id */
  public request = <ReqBody = unknown, ResBody = unknown>(
    body: ReqBody,
    handlers: RequestHandlers<ResBody> = {},
    options: RequestOptions = {},
  ) => {
    const packet: BridgePacket = {
      _id: newId(),
      ack: null,
      flag: { syn: 0 },
      body,
    };

    if (this.state !== "open") {
      this.fail(
        handlers as RequestHandlers,
        new BridgeError(
          "NOT_CONNECTED",
          "브리지가 연결되지 않은 상태에서 요청을 보냈습니다.",
          packet._id,
        ),
      );
      return packet._id;
    }

    // v1 상대는 수신 확인도 에러 응답도 보내지 않으므로, 기다릴 것이 없는 요청은 기록하지 않는다.
    if (this.peerVersion === 1 && !handlers.onResponse && !options.timeout) {
      this.post(packet);
      return packet._id;
    }

    this.sendTracked(
      "request",
      packet,
      handlers as RequestHandlers,
      options.timeout,
    );
    return packet._id;
  };

  /** 받은 메시지의 진입점. 문자열(JSON)과 객체를 모두 받는다 */
  public receive = (raw: unknown) => {
    let packet: BridgePacket;
    try {
      packet = typeof raw === "string" ? JSON.parse(raw) : raw;
    } catch {
      return;
    }
    // window의 message 이벤트에는 브리지와 무관한 메시지도 들어온다.
    if (!packet || typeof packet !== "object" || typeof packet._id !== "string")
      return;

    if (packet.ack === undefined) packet.ack = null;
    if (
      !packet.flag ||
      typeof packet.flag !== "object" ||
      (packet.ack !== null && typeof packet.ack !== "string")
    ) {
      this.emit({ type: "drop:malformed", packet });
      return;
    }

    this.emit({ type: "packet", direction: "in", packet });

    if (packet.flag.syn === 1) {
      if (packet.ack === null) this.onSyn(packet);
      else this.onSynAck(packet);
      return;
    }
    if (packet.flag.ack === 1) return this.onReceipt(packet.ack);

    // 핸드셰이크 최종 ACK
    if (this.synAck && packet.ack === this.synAck._id) {
      if (this.state === "handshaking") this.open();
      return;
    }

    if (packet.ack === null) this.onRequestPacket(packet);
    else this.onResponsePacket(packet);
  };

  public close = (reason: string) => {
    if (this.state === "closed" && this.pending.size === 0 && !this.synId)
      return;

    this.epoch += 1;
    if (this.handshakeTimer) clearTimeout(this.handshakeTimer);
    this.handshakeTimer = null;
    this.handshakeErrorCallbacks.clear();
    this.synId = null;
    this.synAck = null;

    const entries = [...this.pending.values()];
    entries.forEach(this.clearTimers);
    this.pending.clear();
    this.seen.clear();

    this.setState("closed");
    this.emit({ type: "connection:close", reason });

    entries.forEach((entry) => {
      if (entry.kind !== "request") return;
      this.fail(
        entry,
        new BridgeError(
          "CONNECTION_CLOSED",
          `응답을 기다리는 중에 브리지 연결이 종료되었습니다. (${reason})`,
          entry.packet._id,
        ),
      );
    });
  };

  // ---------------------------------------------------------------- 핸드셰이크

  private onSyn(packet: BridgePacket) {
    if (this.side !== "native") return;

    const isNewSyn = packet._id !== this.synId;
    const peerVersion = (packet.v ?? 1) >= PROTOCOL_VERSION ? 2 : 1;

    // v2 웹은 연결당 SYN _id가 하나이므로, 다른 _id의 SYN은 페이지가 다시 시작됐다는 뜻이다.
    if (this.state === "open" && isNewSyn && peerVersion === 2)
      this.close("peer-restart");

    if (isNewSyn || !this.synAck) {
      // v1 웹은 훅마다 SYN을 보내므로, 연결된 상태에서는 상태를 바꾸지 않고 답만 한다.
      if (this.state !== "open") {
        this.peerVersion = peerVersion;
        this.setState("handshaking");
      }
      this.synId = packet._id;
      this.synAck = {
        _id: newId(),
        ack: packet._id,
        flag: { syn: 1 },
        v: PROTOCOL_VERSION,
      };
    }
    this.post(this.synAck);
  }

  private onSynAck(packet: BridgePacket) {
    if (this.side !== "web" || packet.ack !== this.synId) return;

    const finalAck: BridgePacket = {
      _id: newId(),
      ack: packet._id,
      flag: { syn: 0 },
    };

    if (this.state === "open") {
      // 최종 ACK가 사라져 SYN-ACK가 다시 온 경우
      this.post(finalAck);
      return;
    }

    this.peerVersion = (packet.v ?? 1) >= PROTOCOL_VERSION ? 2 : 1;
    if (this.handshakeTimer) clearTimeout(this.handshakeTimer);
    this.handshakeTimer = null;
    this.handshakeErrorCallbacks.clear();
    // 구독자가 open을 보고 바로 요청을 보낼 수 있으므로 최종 ACK를 먼저 보낸다.
    this.post(finalAck);
    this.open();
  }

  private open() {
    this.setState("open");
    this.emit({ type: "connection:open", peerVersion: this.peerVersion });
  }

  // ---------------------------------------------------------------- 수신

  private onReceipt(id: string | null) {
    const entry = id === null ? undefined : this.pending.get(id);
    if (!entry) return;

    clearTimeout(entry.ackTimer);
    entry.delivered = true;
    if (entry.kind === "response") this.pending.delete(entry.packet._id);
  }

  private onRequestPacket(packet: BridgePacket) {
    // 최종 ACK가 사라졌어도 v2 웹은 SYN-ACK를 받은 뒤에만 요청을 보내므로 연결된 것으로 본다.
    if (
      this.side === "native" &&
      this.state === "handshaking" &&
      this.peerVersion === 2
    )
      this.open();

    if (this.state !== "open") {
      // 수신 확인을 보내지 않아야 상대가 재전송한다.
      this.emit({ type: "drop:not-open", packet });
      return;
    }

    this.sendReceipt(packet);
    if (this.isDuplicate(packet)) return;

    const epoch = this.epoch;
    const reply = (fields: Pick<BridgePacket, "body" | "error">) => {
      if (epoch !== this.epoch) return; // 요청을 받은 연결이 이미 종료됨
      this.sendTracked("response", {
        _id: newId(),
        ack: packet._id,
        flag: { syn: 0 },
        ...fields,
      });
    };

    new Promise((resolve) => {
      if (!this.requestHandler)
        throw new Error("요청을 처리할 핸들러가 등록되지 않았습니다.");
      resolve(this.requestHandler(packet.body, packet));
    }).then(
      (body) => reply({ body }),
      (error) => {
        console.error("[bridge] 요청 처리 중 오류 발생:", error);
        // v1 상대는 에러 응답을 모르므로 지금처럼 응답하지 않는다.
        if (this.peerVersion === 2)
          reply({ error: { message: String(error?.message ?? error) } });
      },
    );
  }

  private onResponsePacket(packet: BridgePacket) {
    this.sendReceipt(packet);
    if (this.isDuplicate(packet)) return;

    const entry = this.pending.get(packet.ack!);
    if (!entry || entry.kind !== "request") {
      this.emit({ type: "late", packet });
      return;
    }
    this.settle(entry);

    if (packet.error) {
      this.fail(
        entry,
        new BridgeError(
          "HANDLER_ERROR",
          packet.error.message,
          entry.packet._id,
        ),
      );
      return;
    }
    entry.onResponse?.(packet);
  }

  /** 수신 확인은 중복 메시지에도 항상 보낸다. 재전송이 왔다면 앞의 수신 확인이 도착하지 못한 것이다 */
  private sendReceipt(packet: BridgePacket) {
    if (this.peerVersion !== 2) return;
    this.post({ _id: newId(), ack: packet._id, flag: { syn: 0, ack: 1 } });
  }

  private isDuplicate(packet: BridgePacket) {
    const now = Date.now();
    if ((this.seen.get(packet._id) ?? 0) > now) {
      this.emit({ type: "duplicate", packet });
      return true;
    }
    // Map은 넣은 순서로 순회하므로 앞에서부터 만료된 항목만 지운다.
    for (const [id, expiresAt] of this.seen) {
      if (expiresAt > now) break;
      this.seen.delete(id);
    }
    this.seen.set(packet._id, now + SEEN_TTL);
    return false;
  }

  // ---------------------------------------------------------------- 송신

  private sendTracked(
    kind: Pending["kind"],
    packet: BridgePacket,
    handlers: RequestHandlers = {},
    timeout?: number,
  ) {
    if (kind === "response" && this.peerVersion === 1) {
      this.post(packet);
      return;
    }

    const entry: Pending = {
      kind,
      packet,
      onResponse: handlers.onResponse,
      onError: handlers.onError,
      attempts: 0,
      delivered: false,
      sentAt: Date.now(),
    };
    // 전송 도중 응답이 들어와도 찾을 수 있도록 전송보다 먼저 등록한다.
    this.pending.set(packet._id, entry);

    if (timeout && timeout > 0) {
      entry.deadlineTimer = setTimeout(() => {
        this.settle(entry);
        this.emit({ type: "request:timeout", packet });
        this.fail(
          entry,
          new BridgeError(
            "RESPONSE_TIMEOUT",
            `${timeout}ms 안에 응답을 받지 못했습니다. 상대의 처리 결과는 알 수 없습니다.`,
            packet._id,
          ),
        );
      }, timeout);
    }

    this.transmit(entry);
  }

  private transmit(entry: Pending) {
    entry.attempts += 1;
    this.post(entry.packet);

    // v1 상대는 수신 확인을 보내지 않으므로 재전송하지 않는다.
    if (this.peerVersion !== 2) return;
    // 전송 도중 응답이나 수신 확인이 이미 처리된 경우
    if (!this.pending.has(entry.packet._id) || entry.delivered) return;

    entry.ackTimer = setTimeout(() => {
      if (entry.attempts < MAX_SEND) {
        this.emit({
          type: "retransmit",
          packet: entry.packet,
          attempt: entry.attempts + 1,
        });
        this.transmit(entry);
        return;
      }

      this.settle(entry);
      this.emit({ type: "delivery:failed", packet: entry.packet });
      if (entry.kind === "response") {
        console.warn(
          "[bridge] 응답을 전달하지 못했습니다. 요청 _id:",
          entry.packet.ack,
        );
        return;
      }
      this.fail(
        entry,
        new BridgeError(
          "DELIVERY_FAILED",
          `${MAX_SEND}회 전송했지만 수신 확인을 받지 못했습니다.`,
          entry.packet._id,
        ),
      );
    }, ACK_TIMEOUT);
  }

  private post(packet: BridgePacket) {
    this.emit({ type: "packet", direction: "out", packet });
    let posted = false;
    try {
      posted = this.transport.post(JSON.stringify(packet));
    } catch {
      posted = false;
    }
    if (!posted) this.emit({ type: "drop:no-transport", packet });
  }

  // ---------------------------------------------------------------- 공통

  private clearTimers = (entry: Pending) => {
    clearTimeout(entry.ackTimer);
    clearTimeout(entry.deadlineTimer);
  };

  private settle(entry: Pending) {
    this.clearTimers(entry);
    this.pending.delete(entry.packet._id);
  }

  private fail(handlers: RequestHandlers, error: BridgeError) {
    if (handlers.onError) handlers.onError(error);
    else console.warn(`[bridge] ${error.code}: ${error.message}`);
  }

  private setState(next: ConnectionState) {
    if (this.state === next) return;
    this.state = next;
    this.listeners.forEach((listener) => listener(next));
  }

  private emit(event: BridgeCoreEvent) {
    try {
      this.onEvent?.(event);
    } catch {
      /* 관찰 로직이 통신을 깨지 않도록 격리 */
    }
  }
}

import type { WebviewBridgeMessage } from "../types";

/**
 * 브리지 통신 관찰(Inspector) — 코어 이벤트 버스.
 *
 * 모든 메시지가 반드시 통과하는 관문(send/receive)에서 emit()을 호출하면,
 * 여기서 원시 와이어 포맷({_id, ack, flag, body})을 의미 있는 이벤트로 승격하고
 * 요청↔응답을 _id/ack로 상관(correlate)해 왕복시간(RTT)·타임아웃을 계산한다.
 *
 * 구독자가 하나도 없으면 emit()은 즉시 반환하므로 평상시 오버헤드가 없다.
 */

export type BridgeSide = "native" | "web";
export type BridgeDirection = "out" | "in";

export type BridgeEventKind =
  | "handshake:syn"
  | "handshake:syn-ack"
  | "handshake:ack"
  | "request"
  | "response"
  | "request:timeout"
  | "unknown";

export interface BridgeEvent {
  /** 이 이벤트를 관찰한 주체 (이 번들은 항상 "native") */
  side: BridgeSide;
  /** out = 이 쪽에서 보냄, in = 이 쪽에서 받음 */
  direction: BridgeDirection;
  /** 핸드셰이크/요청/응답/타임아웃 등 의미 분류 */
  kind: BridgeEventKind;
  /** 메시지 고유 id (_id) */
  id: string;
  /** 응답 대상 요청의 _id (요청이면 null) */
  ack: string | null;
  /** 핸드셰이크 SYN 플래그 */
  syn: 0 | 1;
  /** 실제 페이로드 */
  body?: unknown;
  /** 타임스탬프(ms) */
  at: number;
  /** 응답/타임아웃 이벤트에만: 대응 요청 이후 경과 시간(ms) */
  rttMs?: number;
  /** 원본 메시지 전체 */
  raw: WebviewBridgeMessage;
}

export type BridgeEventListener = (event: BridgeEvent) => void;

export interface BridgeDebugOptions {
  /** 이벤트 싱크를 교체(기본: 콘솔 포매터) */
  logger?: BridgeEventListener;
  /** 민감한 body를 로깅 전에 마스킹 */
  redactBody?: (body: unknown, event: BridgeEvent) => unknown;
  /** 응답이 오지 않는 요청을 감지할 시간(ms). 0이면 비활성화. 기본 1000 */
  timeoutMs?: number;
}

const SIDE: BridgeSide = "native";

/** 응답을 기다리는(내가 보낸) 메시지 기록 — RTT/타임아웃/분류 보정용 */
interface PendingEntry {
  kind: BridgeEventKind;
  at: number;
}

class BridgeInspector {
  private listeners = new Set<BridgeEventListener>();
  private consoleUnsub: (() => void) | null = null;
  private pending = new Map<string, PendingEntry>();
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private timeoutMs = 1000;

  /** 이벤트 구독. 반환값을 호출하면 구독 해제. 구독이 하나라도 있으면 수집이 켜진다. */
  public on = (listener: BridgeEventListener): (() => void) => {
    this.listeners.add(listener);
    return () => this.off(listener);
  };

  private off = (listener: BridgeEventListener) => {
    this.listeners.delete(listener);
    if (this.listeners.size === 0) this.reset();
  };

  private reset = () => {
    this.timers.forEach((timer) => clearTimeout(timer));
    this.timers.clear();
    this.pending.clear();
  };

  /** 콘솔 로거를 붙여 관찰을 켠다(런타임 토글 ON) */
  public enable = (options: BridgeDebugOptions = {}) => {
    if (options.timeoutMs !== undefined) this.timeoutMs = options.timeoutMs;

    this.consoleUnsub?.(); // 재호출 시 중복 로거 방지
    const sink = options.logger ?? createConsoleLogger();
    const redact = options.redactBody;
    this.consoleUnsub = this.on((event) =>
      sink(redact ? { ...event, body: redact(event.body, event) } : event),
    );
  };

  /** 콘솔 로거를 떼어 관찰을 끈다(런타임 토글 OFF). 다른 구독자는 유지된다. */
  public disable = () => {
    this.consoleUnsub?.();
    this.consoleUnsub = null;
  };

  /** 모든 관문에서 호출되는 진입점. 구독자가 없으면 즉시 반환(제로 오버헤드). */
  public emit = (direction: BridgeDirection, raw: WebviewBridgeMessage) => {
    if (this.listeners.size === 0) return;

    let event: BridgeEvent;
    try {
      event = this.record(direction, raw);
    } catch {
      return; // 관찰 로직이 브리지 통신을 절대 깨지 않도록 방어
    }

    this.dispatch(event);
  };

  private dispatch = (event: BridgeEvent) => {
    this.listeners.forEach((listener) => {
      try {
        listener(event);
      } catch {
        /* 구독자 예외 격리 */
      }
    });
  };

  private record = (
    direction: BridgeDirection,
    raw: WebviewBridgeMessage,
  ): BridgeEvent => {
    const at = Date.now();
    const id = raw._id;
    const ack = raw.ack ?? null;
    const syn = (raw.flag?.syn ?? 0) as 0 | 1;
    const hasBody = raw.body !== undefined && raw.body !== null;

    let kind: BridgeEventKind = "unknown";
    let rttMs: number | undefined;

    if (direction === "in" && ack !== null) {
      // 내가 보낸 요청/핸드셰이크에 대한 응답
      const entry = this.pending.get(ack);
      if (entry) {
        kind = replyKind(entry.kind);
        rttMs = at - entry.at;
        this.pending.delete(ack);
        this.clearTimer(ack);
      } else {
        kind = hasBody ? "response" : "handshake:ack";
      }
    } else if (ack === null) {
      // 요청 또는 핸드셰이크 SYN
      kind = syn === 1 ? "handshake:syn" : hasBody ? "request" : "unknown";
    } else if (syn === 1) {
      // ack != null : SYN-ACK
      kind = "handshake:syn-ack";
    } else {
      // ack != null : 응답 또는 최종 ACK (body 유무로 근사)
      kind = hasBody ? "response" : "handshake:ack";
    }

    const event: BridgeEvent = {
      side: SIDE,
      direction,
      kind,
      id,
      ack,
      syn,
      body: raw.body,
      at,
      rttMs,
      raw,
    };

    // 응답을 기다리는 메시지면 pending 등록 + 타임아웃 예약
    if (direction === "out" && expectsReply(kind)) {
      this.pending.set(id, { kind, at });
      this.scheduleTimeout(id, event);
    }

    return event;
  };

  private scheduleTimeout = (id: string, requestEvent: BridgeEvent) => {
    if (this.timeoutMs <= 0) return;

    const timer = setTimeout(() => {
      this.timers.delete(id);
      if (!this.pending.has(id)) return; // 이미 응답이 도착함
      this.pending.delete(id);
      this.dispatch({
        ...requestEvent,
        kind: "request:timeout",
        at: Date.now(),
        rttMs: this.timeoutMs,
      });
    }, this.timeoutMs);

    // Node 환경에서 타이머가 프로세스를 붙잡지 않도록(RN/브라우저엔 unref 없음)
    (timer as unknown as { unref?: () => void })?.unref?.();
    this.timers.set(id, timer);
  };

  private clearTimer = (id: string) => {
    const timer = this.timers.get(id);
    if (timer) {
      clearTimeout(timer);
      this.timers.delete(id);
    }
  };
}

/** 내가 보낸 메시지에 대한 상대의 응답이 어떤 종류인지 */
function replyKind(sentKind: BridgeEventKind): BridgeEventKind {
  switch (sentKind) {
    case "handshake:syn":
      return "handshake:syn-ack";
    case "handshake:syn-ack":
      return "handshake:ack";
    default:
      return "response";
  }
}

/** 응답을 기다리는(= pending에 넣어야 하는) 종류인지 */
function expectsReply(kind: BridgeEventKind): boolean {
  return (
    kind === "request" ||
    kind === "handshake:syn" ||
    kind === "handshake:syn-ack"
  );
}

function shortId(id: string): string {
  return id.length > 4 ? id.slice(-4) : id;
}

/** 기본 콘솔 포매터: `→/← [side] kind #id (rtt)` + body */
function createConsoleLogger(): BridgeEventListener {
  return (event) => {
    const arrow = event.direction === "out" ? "→" : "←";
    const rtt = event.rttMs != null ? ` (rtt ${event.rttMs}ms)` : "";
    const head = `${arrow} [${event.side}] ${event.kind} #${shortId(event.id)}${rtt}`;
    // 디버그 로거는 정보성 출력에 console.log를 의도적으로 사용한다.
    // eslint-disable-next-line no-console
    const log = event.kind === "request:timeout" ? console.warn : console.log;

    if (event.body !== undefined) log(head, event.body);
    else log(head);
  };
}

/** 이 번들(native)의 단일 인스펙터 인스턴스 */
export const inspector = new BridgeInspector();

/** 콘솔 로깅을 켠다(런타임 토글). options로 싱크/마스킹/타임아웃 조절 */
export const enableBridgeDebug = (options?: BridgeDebugOptions) =>
  inspector.enable(options);

/** 콘솔 로깅을 끈다 */
export const disableBridgeDebug = () => inspector.disable();

/**
 * 저수준 구독 API — 콘솔 대신(또는 함께) 이벤트를 직접 받는다.
 * 인앱 오버레이/외부 devtools 등 후속 소비자의 기반. 반환값으로 구독 해제.
 */
export const onBridgeEvent = (listener: BridgeEventListener) =>
  inspector.on(listener);

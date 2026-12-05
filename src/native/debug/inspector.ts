import type { BridgeCoreEvent } from "../../shared/BridgeConnection";
import type { WebviewBridgeMessage } from "../types";

/**
 * 브리지 통신 관찰(Inspector) — 코어 이벤트 버스.
 *
 * 코어(BridgeConnection)가 report()로 넘기는 이벤트를 받아,
 * 원시 와이어 포맷({_id, ack, flag, body})을 의미 있는 이벤트로 승격하고
 * 요청↔응답을 _id/ack로 상관(correlate)해 왕복시간(RTT)을 계산한다.
 * 재전송, 타임아웃, 연결 종료 같은 판정은 코어가 내린 결과를 그대로 전달한다.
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
  /** 수신 확인 전용 메시지 */
  | "ack"
  /** 수신 확인이 없어 같은 메시지를 다시 보냄 */
  | "retransmit"
  /** 이미 받은 메시지가 다시 도착해 버림 */
  | "duplicate"
  /** 대기 중인 요청이 없는 응답이 도착해 버림 (타임아웃 이후 등) */
  | "late"
  /** 재전송을 다 해도 수신 확인이 없음 */
  | "delivery:failed"
  /** 응답 기한이 지남 */
  | "request:timeout"
  | "connection:open"
  | "connection:close"
  /** 전송 수단이 없어 보내지 못함 */
  | "drop:no-transport"
  /** 연결 전에 도착한 요청을 버림 */
  | "drop:not-open"
  /** 형식이 잘못된 메시지를 버림 */
  | "drop:malformed"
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
  /** 응답/수신 확인/타임아웃 이벤트에만: 대응 요청 이후 경과 시간(ms) */
  rttMs?: number;
  /** retransmit 이벤트에만: 몇 번째 전송인지 */
  attempt?: number;
  /** connection:close 이벤트에만: 종료 사유 */
  reason?: string;
  /** connection:open 이벤트에만: 상대의 프로토콜 버전 */
  peerVersion?: 1 | 2;
  /** 원본 메시지 전체 (연결 이벤트에는 없다) */
  raw?: WebviewBridgeMessage;
}

export type BridgeEventListener = (event: BridgeEvent) => void;

export interface BridgeDebugOptions {
  /** 이벤트 싱크를 교체(기본: 콘솔 포매터) */
  logger?: BridgeEventListener;
  /** 민감한 body를 로깅 전에 마스킹 */
  redactBody?: (body: unknown, event: BridgeEvent) => unknown;
  /**
   * @deprecated 더 이상 쓰이지 않는다. 타임아웃은 코어가 판정하며,
   * 요청의 timeout 옵션으로 지정한 기한이 지나면 request:timeout 이벤트가 발생한다.
   */
  timeoutMs?: number;
}

const SIDE: BridgeSide = "native";

/** 응답을 기다리는(내가 보낸) 메시지 기록 — RTT/분류 보정용 */
interface PendingEntry {
  kind: BridgeEventKind;
  at: number;
}

class BridgeInspector {
  private listeners = new Set<BridgeEventListener>();
  private consoleUnsub: (() => void) | null = null;
  private pending = new Map<string, PendingEntry>();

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
    this.pending.clear();
  };

  /** 콘솔 로거를 붙여 관찰을 켠다(런타임 토글 ON) */
  public enable = (options: BridgeDebugOptions = {}) => {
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

  /** 코어 이벤트의 진입점. 구독자가 없으면 즉시 반환(제로 오버헤드). */
  public report = (coreEvent: BridgeCoreEvent) => {
    if (this.listeners.size === 0) return;
    if (coreEvent.type === "packet")
      return this.emit(coreEvent.direction, coreEvent.packet);

    const at = Date.now();
    if (coreEvent.type === "connection:open") {
      this.dispatch({ ...EMPTY_EVENT, kind: coreEvent.type, at, peerVersion: coreEvent.peerVersion });
      return;
    }
    if (coreEvent.type === "connection:close") {
      this.pending.clear();
      this.dispatch({ ...EMPTY_EVENT, kind: coreEvent.type, at, reason: coreEvent.reason });
      return;
    }

    const { packet, type, attempt } = coreEvent;
    const sentAt = this.pending.get(packet._id)?.at;
    if (type === "delivery:failed" || type === "request:timeout")
      this.pending.delete(packet._id);

    this.dispatch({
      side: SIDE,
      direction: OUTBOUND_KINDS.has(type) ? "out" : "in",
      kind: type,
      id: packet._id,
      ack: packet.ack ?? null,
      syn: (packet.flag?.syn ?? 0) as 0 | 1,
      body: packet.body,
      at,
      rttMs: sentAt === undefined ? undefined : at - sentAt,
      attempt,
      raw: packet,
    });
  };

  /** 주고받은 메시지 1건을 분류해 이벤트로 내보낸다. */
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
    // 에러 응답은 body 없이 error만 담는다.
    const hasBody = raw.body != null || raw.error != null;

    let kind: BridgeEventKind = "unknown";
    let rttMs: number | undefined;

    if (raw.flag?.ack === 1) {
      // 수신 확인: 응답이 아직 남았으므로 pending은 지우지 않는다.
      kind = "ack";
      const entry = direction === "in" && ack !== null && this.pending.get(ack);
      if (entry) rttMs = at - entry.at;
    } else if (syn === 1 && ack !== null) {
      kind = "handshake:syn-ack";
      const entry = direction === "in" && this.pending.get(ack);
      if (entry) {
        rttMs = at - entry.at;
        this.pending.delete(ack);
      }
    } else if (direction === "in" && ack !== null) {
      // 내가 보낸 요청/핸드셰이크에 대한 응답
      const entry = this.pending.get(ack);
      if (entry) {
        kind = replyKind(entry.kind);
        rttMs = at - entry.at;
        this.pending.delete(ack);
      } else {
        kind = hasBody ? "response" : "handshake:ack";
      }
    } else if (ack === null) {
      // 요청 또는 핸드셰이크 SYN
      kind = syn === 1 ? "handshake:syn" : hasBody ? "request" : "unknown";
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

    // 응답을 기다리는 메시지면 pending 등록 (재전송은 처음 보낸 시각을 유지)
    if (direction === "out" && expectsReply(kind) && !this.pending.has(id))
      this.pending.set(id, { kind, at });

    return event;
  };
}

/** 메시지가 없는 연결 이벤트의 기본값 */
const EMPTY_EVENT = {
  side: SIDE,
  direction: "in",
  id: "",
  ack: null,
  syn: 0,
} as const;

/** 내가 보낸 메시지에 대해 코어가 내린 판정들 */
const OUTBOUND_KINDS = new Set<string>([
  "retransmit",
  "delivery:failed",
  "request:timeout",
  "drop:no-transport",
]);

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

/** 경고로 출력할 종류: 통신이 기대대로 되지 않았다는 판정들 */
const WARN_KINDS = new Set<BridgeEventKind>([
  "retransmit",
  "late",
  "delivery:failed",
  "request:timeout",
  "connection:close",
  "drop:no-transport",
  "drop:not-open",
  "drop:malformed",
]);

/** 기본 콘솔 포매터: `→/← [side] kind #id (rtt)` + body */
function createConsoleLogger(): BridgeEventListener {
  return (event) => {
    const arrow = event.direction === "out" ? "→" : "←";
    const id = event.id ? ` #${shortId(event.id)}` : "";
    const details = [
      event.rttMs != null && `rtt ${event.rttMs}ms`,
      event.attempt != null && `attempt ${event.attempt}`,
      event.reason,
      event.peerVersion != null && `peer v${event.peerVersion}`,
    ].filter(Boolean);
    const detail = details.length ? ` (${details.join(", ")})` : "";
    const head = `${arrow} [${event.side}] ${event.kind}${id}${detail}`;
    // 디버그 로거는 정보성 출력에 console.log를 의도적으로 사용한다.
    // eslint-disable-next-line no-console
    const log = WARN_KINDS.has(event.kind) ? console.warn : console.log;

    if (event.body !== undefined) log(head, event.body);
    else log(head);
  };
}

/** 이 번들(native)의 단일 인스펙터 인스턴스 */
export const inspector = new BridgeInspector();

/** 콘솔 로깅을 켠다(런타임 토글). options로 싱크/마스킹 조절 */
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

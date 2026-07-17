const ISN = Math.floor(Math.random() * 1000000); // Initial Sequence Number
const TIMEOUT = 1000; // 핸드셰이크 재시도 간격(ms) 기본값
const HANDSHAKE_MAX_RETRY = 3; // 핸드셰이크 최대 시도 횟수(초과 시 중단)
const SET = 1; // Set Flag
const RESET = 0; // Acknowledgment Flag
const BLANK = null; // Empty String

const BRIDGE = Object.freeze({
  ISN,
  TIMEOUT,
  HANDSHAKE_MAX_RETRY,
  SET,
  RESET,
  BLANK,
});

export default BRIDGE;

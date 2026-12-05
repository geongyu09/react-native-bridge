# Bridge

TCP 3-way Handshake 프로토콜 기반의 웹뷰-네이티브 양방향 통신 라이브러리입니다.

[🔗 blog post](https://geongyu09.github.io/post/webviewThreeWayHandshake/)

## 설치

```bash
npm install @geongyu/react-native-bridge
# 또는
yarn add @geongyu/react-native-bridge
```

Native(React Native)와 Web(Next.js 등)에서 각각 다음 peer dependency가 필요합니다.

- **Native**: `react`, `react-native`, `react-native-webview`
- **Web**: `react`, `react-dom`

## 개요

Bridge는 React Native 앱과 웹뷰 간의 안정적이고 타입 안전한 양방향 통신을 제공합니다. 기존 `postMessage` 방식의 단방향 통신을 넘어, 요청-응답 패턴과 콜백 기반 비동기 처리를 지원합니다.

### 주요 특징

- **요청-응답 패턴**: 메시지 전송 시 콜백을 등록하여 응답을 비동기로 받을 수 있습니다
- **타입 안전성**: TypeScript 제네릭을 활용한 완전한 타입 체크를 제공합니다
- 3-way Handshake로 연결을 준비하고, 양쪽이 새 버전이면 요청과 응답의 수신을 확인해 필요한 경우 재전송합니다.
- **플랫폼 독립성**: iOS/Android 자동 감지 및 동일한 API 제공
- **에러 핸들링**: Strict mode와 Validator를 통한 견고한 에러 처리
- **통신 관찰(Inspector)**: 런타임 토글 한 줄로 브리지 트래픽·RTT·타임아웃을 콘솔이나 커스텀 싱크로 관찰 (평상시 오버헤드 0)

## 빠른 시작

### Native에서 사용하기

React Native 앱에서 웹뷰로 메시지를 전송하고 응답을 받습니다.

```typescript
import { useState } from 'react';
import { Button, View } from 'react-native';
import {
  usePostMessageBridge,
  WebviewWithBridge,
} from '@geongyu/react-native-bridge/native';

function MapScreen() {
  const { ref, postMessage } = usePostMessageBridge();
  const [hasConnected, setHasConnected] = useState(false);

  const requestLocation = () => {
    postMessage({
      message: { type: 'getCurrentLocation' },
      onResponse: (response) => {
        console.log('위치:', response);
      },
      onError: (error) => {
        console.error('에러:', error);
      }
    });
  };

  return (
    <View>
      <WebviewWithBridge
        ref={ref}
        source={{ uri: 'https://web.sangyeol.com' }}
        onReadyToMessage={() => setHasConnected(true)}
      />
      <Button title="위치 요청" onPress={requestLocation} disabled={!hasConnected} />
    </View>
  );
}
```

`WebviewWithBridge`의 `onBridgeMessage`에서 웹의 요청을 받고 응답을 반환합니다.

```typescript
import { WebviewWithBridge } from '@geongyu/react-native-bridge/native';

function MapScreen() {
  return (
    <WebviewWithBridge
      source={{ uri: 'https://web.sangyeol.com' }}
      onBridgeMessage={(message) => {
        // 웹에서 보낸 요청 처리
        if (message.type === 'openCamera') {
          return { success: true };
        }
      }}
      onReadyToMessage={() => {
        console.log('웹뷰 준비 완료');
      }}
    />
  );
}
```

### Web에서 사용하기

Next.js 웹 앱에서 네이티브로 메시지를 전송하고 응답을 받습니다.

```typescript
'use client';

import { useBridge } from '@geongyu/react-native-bridge/web';

function MapPage() {
  const { request, isReady } = useBridge();

  const openCamera = () => {
    request({
      requestMessage: { type: 'openCamera' },
      responseCallback: (response) => {
        console.log('카메라 결과:', response);
      },
      onErrorCallback: (error) => {
        console.error('에러:', error);
      }
    });
  };

  return (
    <button onClick={openCamera} disabled={!isReady}>
      카메라 열기
    </button>
  );
}
```

네이티브의 요청을 받으려면 웹 앱의 루트 레이아웃에 `BridgeRequestListener`를 한 번 마운트합니다.

```typescript
// app/layout.tsx
import { BridgeRequestListener } from '@geongyu/react-native-bridge/web';

export default function RootLayout({ children }) {
  return (
    <html>
      <body>
        <BridgeRequestListener
          onRequest={(message) => {
            if (message.type === 'getCurrentLocation') {
              const position = getCachedPosition();
              return { lat: position.lat, lng: position.lng };
            }
          }}
        />
        {children}
      </body>
    </html>
  );
}
```

## API Reference

### Native API

#### `usePostMessageBridge<ReqType, ResType>()`

웹뷰로 메시지를 전송하는 React Hook입니다.

**타입 파라미터**

- `ReqType`: 요청 메시지의 타입
- `ResType`: 응답 메시지의 타입

**반환값**

```typescript
{
  ref: RefObject<WebView>;
  postMessage: (props: PostMessageProps<ReqType, ResType>) => void;
}
```

**PostMessageProps**

`postMessage({ message, onResponse, onError, timeout })`으로 요청을 보냅니다. `onError?: (error: Error) => void`로 브리지 에러를 받고, `timeout?: number`로 응답 기한(ms)을 지정합니다. 응답 기한을 생략하면 기한을 두지 않습니다.

**사용 예시**

`onReadyToMessage`가 호출된 뒤에 `postMessage`를 실행합니다.

```typescript
interface LocationRequest {
  type: "getLocation";
}

interface LocationResponse {
  lat: number;
  lng: number;
}

const { ref, postMessage } = usePostMessageBridge<
  LocationRequest,
  LocationResponse
>();

postMessage({
  message: { type: "getLocation" },
  onResponse: (res) => {
    console.log(res.lat, res.lng); // 타입 안전
  },
  onError: (error) => {
    console.error(error);
  },
});
```

#### `<WebviewWithBridge />`

브릿지 기능이 통합된 WebView 컴포넌트입니다.

**Props**

```typescript
interface WebViewWithBridgeProps<ReqMessage, ResMessage> {
  // 웹으로부터 요청을 받았을 때 실행될 핸들러
  onBridgeMessage?: (
    reqMessage: ReqMessage
  ) => ResMessage | Promise<ResMessage> | void;

  // Handshake가 완료될 때마다 실행될 콜백
  onReadyToMessage?: () => void;

  // 메시지 수신 시 실행될 미들웨어
  middleware?: (message: ReqMessage) => void;

  // 빈 응답을 에러로 처리할지 여부 (기본값은 true)
  strictMode?: boolean;

  // WebView의 ref
  ref?: Ref<WebView>;

  // 나머지 WebView props
  ...WebViewProps
}
```

`onBridgeMessage`는 웹의 요청을 받았을 때 실행합니다. 웹에서 body가 있는 응답을 보내면 요청에 등록한 `onResponse`에서 해당 응답을 받습니다.

**사용 예시**

```typescript
<WebviewWithBridge<
  { type: string; data?: any },
  { success: boolean; data?: any }
>
  source={{ uri: 'https://example.com' }}
  onBridgeMessage={async (message) => {
    if (message.type === 'getPhoto') {
      const photo = await pickImage();
      return { success: true, data: photo };
    }
  }}
  onReadyToMessage={() => {
    console.log('웹뷰 통신 준비 완료');
  }}
  strictMode={false}
/>
```

### Web API

#### `useBridge<ReqBody, ResBody>()`

네이티브로 메시지를 전송하는 React Hook입니다.

**타입 파라미터**

- `ReqBody`: 요청 메시지의 body 타입
- `ResBody`: 응답 메시지의 body 타입

**반환값**

```typescript
{
  request: (props: RequestProps<ReqBody, ResBody>) => void;
  isReady: boolean;
}
```

`isReady`는 핸드셰이크가 완료되면 `true`가 됩니다. 연결이 준비되기 전에 호출한 `request`는 메시지를 보내지 않고 `NOT_CONNECTED`로 끝납니다.

**RequestProps**

```typescript
interface RequestProps<ReqBody, ResBody> {
  requestMessage: ReqBody;
  responseCallback?: (resMessage: ResBody) => void;
  onErrorCallback?: (error: Error) => void;
  timeout?: number;
}
```

`responseCallback`은 응답 body가 `0`, `false`, `""`일 때도 호출합니다. body가 `null`이나 `undefined`이면 호출하지 않습니다.

**사용 예시**

```typescript
interface CameraRequest {
  type: "openCamera";
  options?: {
    quality: number;
  };
}

interface CameraResponse {
  uri: string;
  width: number;
  height: number;
}

const { request, isReady } = useBridge<CameraRequest, CameraResponse>();

function openCamera() {
  if (!isReady) return;

  request({
    requestMessage: {
      type: "openCamera",
      options: { quality: 0.8 },
    },
    responseCallback: (res) => {
      console.log(res.uri); // 타입 안전
    },
    onErrorCallback: (err) => {
      console.error(err);
    },
  });
}
```

#### `<BridgeRequestListener />`

네이티브로부터의 요청을 수신하는 컴포넌트입니다.

한 번에 하나만 마운트합니다. 여러 개를 마운트하면 마지막으로 마운트한 리스너만 요청을 처리합니다.

**Props**

```typescript
interface BridgeRequestListenerProps<RequestType, ResponseType> {
  // 네이티브로부터 요청을 받았을 때 실행될 핸들러
  onRequest: (reqMessage: RequestType) => ResponseType;

  // 요청 메시지 유효성 검사 함수
  requestValidator?: (reqMessage?: RequestType) => boolean;

  // 응답이 없을 때 에러를 던질지 여부 (기본값: false)
  strictMode?: boolean;
}
```

**사용 예시**

```typescript
<BridgeRequestListener<
  { type: string; data?: any },
  { success: boolean; result?: any }
>
  onRequest={(message) => {
    switch (message.type) {
      case 'getCurrentLocation':
        const pos = getCurrentPosition();
        return { success: true, result: pos };

      case 'getLocalStorage':
        const data = localStorage.getItem(message.data.key);
        return { success: true, result: data };

      default:
        return { success: false };
    }
  }}
  requestValidator={(message) => {
    return message?.type !== undefined;
  }}
  strictMode={true}
/>
```

### 응답 기한 `timeout`과 에러 코드

웹의 `request`와 앱의 `postMessage`에 전달하는 `timeout`은 요청을 보낸 때부터 응답이 도착할 때까지의 기한(ms)입니다. 기한이 지나면 `RESPONSE_TIMEOUT`으로 끝나며, 옵션을 생략하면 기한을 두지 않습니다. 기한에는 상대의 처리 시간과 사용자 입력을 기다리는 시간이 포함되므로, 이미지 선택이나 권한 요청에는 넉넉하게 지정하거나 생략합니다. 기한이 지난 뒤 도착한 응답은 버리며 상대에서 진행 중인 동작은 계속됩니다.

웹의 `onErrorCallback`과 앱의 `onError`는 브리지 에러가 발생하면 `BridgeError`를 받습니다. `error.code`로 원인을 구분할 수 있으며, `BridgeError`와 `BridgeErrorCode`는 `/web`과 `/native`에서 모두 내보냅니다.

| `error.code` | 의미 | 다시 요청해도 되는가 |
| --- | --- | --- |
| `NOT_CONNECTED` | 핸드셰이크가 끝나기 전에 요청했습니다. 메시지는 전송되지 않았습니다. | `isReady`가 `true`가 된 뒤 보냅니다. 앱에서는 `onReadyToMessage`로 연결이 준비된 시점을 확인합니다. |
| `DELIVERY_FAILED` | 세 번 보냈지만 수신 확인을 받지 못했습니다. | 대체로 다시 요청할 수 있습니다. 상대가 3초 넘게 멈췄다가 뒤늦게 처리했을 수 있습니다. |
| `RESPONSE_TIMEOUT` | 상대가 요청을 받았지만 기한 안에 응답을 받지 못해 처리 결과를 알 수 없습니다. | 결제처럼 한 번만 실행해야 하는 요청은 상태를 먼저 조회합니다. |
| `CONNECTION_CLOSED` | 페이지를 다시 로드하는 등의 이유로 응답을 기다리는 중에 연결이 종료됐습니다. | 새 연결이 준비된 뒤에 다시 보낼지 판단합니다. |
| `HANDLER_ERROR` | 상대의 요청 핸들러가 실패했습니다. `error.message`에서 상대가 보낸 메시지를 확인할 수 있습니다. | 핸들러가 실패한 원인에 따라 판단합니다. |

웹에서 `onErrorCallback`을 생략하면 `console.warn`으로 에러를 출력합니다. `responseCallback`이 예외를 던지면 `onErrorCallback`에 일반 `Error`를 전달합니다.

### 연결과 대기 요청 조회 `getBridgeSnapshot()`

응답이 오지 않을 때 웹에서는 `getBridgeSnapshot()`을, 앱에서는 해당 WebView의 ref를 넘겨 `getBridgeSnapshot(ref)`를 호출합니다. 각 함수는 해당 환경의 엔트리(`/web` 또는 `/native`)에서 가져옵니다.

반환값의 형태는 `{ side, state, peerVersion, pending: [{ id, kind, attempts, delivered, ageMs }], seenSize }`입니다.

- `side`, `state`, `peerVersion`으로 조회한 쪽, 현재 연결 상태, 상대 프로토콜 버전을 확인합니다.
- `pending`에서 메시지 ID와 종류(`id`, `kind`), 전송 횟수(`attempts`), 수신 확인 여부(`delivered`), 대기 시간(`ageMs`)을 확인합니다.
- `seenSize`는 중복 수신을 판별하기 위해 기억하는 메시지 ID의 개수입니다.

## 아키텍처

### TCP 3-way Handshake

웹이 SYN을 보내면 앱이 SYN-ACK으로 응답하고 웹이 최종 ACK를 보냅니다. 양쪽이 새 버전이면 SYN과 SYN-ACK에 `v: 2`를 담습니다.

```
Web                       Native
 │         SYN              │  { _id: webId, ack: null, flag: { syn: 1 }, v: 2 }
 ├─────────────────────────>│
 │         SYN-ACK          │  { _id: nativeId, ack: webId, flag: { syn: 1 }, v: 2 }
 │<─────────────────────────┤
 │         ACK              │  { _id: finalId, ack: nativeId, flag: { syn: 0 } }
 ├─────────────────────────>│
 ✓ 연결 완료                ✓ 연결 완료
```

웹은 SYN을 재시도할 때 같은 `_id`를 사용합니다. 최종 ACK가 유실되면 앱은 웹의 첫 요청을 받았을 때 연결이 완료된 것으로 처리합니다. 웹 페이지를 다시 로드하면 웹은 새 `_id`로 SYN을 보냅니다. 앱은 이전 연결의 대기 요청을 `CONNECTION_CLOSED`로 끝내고 새 핸드셰이크를 시작합니다. 새 연결이 준비되면 `onReadyToMessage`를 다시 호출합니다.

핸드셰이크 상태는 연결 단위로 관리합니다. 여러 컴포넌트에서 `useBridge`를 사용하고 `BridgeRequestListener`를 함께 마운트해도 연결당 핸드셰이크는 한 번만 진행합니다. 연결이 준비된 뒤 마운트한 컴포넌트에서도 `isReady`는 처음부터 `true`입니다. 앱에서는 WebView ref마다 별도의 연결을 관리합니다.

상대의 SYN 또는 SYN-ACK에 `v`가 없으면 구버전(v0.2.x) 방식으로 통신합니다. 수신 확인, 재전송, 에러 응답은 양쪽이 모두 새 버전일 때 사용합니다.

### 메시지 구조

모든 메시지는 같은 형식을 사용하며, 메시지 종류에 따라 선택 필드를 채웁니다.

```typescript
interface WebviewBridgeMessage<Body> {
  _id: string; // 메시지 고유 ID (랜덤 생성)
  ack: string | null; // 응답이나 수신 확인이 가리키는 메시지 ID
  flag: {
    syn: 0 | 1; // SYN 플래그 (1=SET, 0=RESET)
    ack?: 1; // 수신 확인 전용 메시지에 설정
  };
  body?: Body; // 실제 전달 데이터
  error?: { message: string }; // 요청 핸들러가 실패했을 때 에러 응답에 포함
  v?: 2; // SYN과 SYN-ACK에 담는 프로토콜 버전
}
```

수신 확인 전용 메시지는 `flag.ack`가 `1`이며, 최상위 `ack`에 방금 받은 메시지의 `_id`를 담습니다.

### 신뢰 전송(수신 확인과 재전송)

요청이나 응답을 받으면 즉시 수신 확인을 보냅니다. SYN, SYN-ACK, 최종 ACK와 수신 확인 메시지에는 별도의 수신 확인을 보내지 않습니다.

보낸 쪽은 1초 안에 수신 확인이 없으면 같은 `_id`로 다시 보냅니다. 최초 전송을 포함해 1초 간격으로 총 세 번 보내며, 첫 전송부터 3초가 지날 때까지 수신 확인이 없으면 `DELIVERY_FAILED`로 끝납니다. 받은 쪽은 `_id`를 10초 동안 기억합니다. 같은 `_id`의 메시지가 다시 오면 수신 확인을 다시 보내고 핸들러 실행은 건너뜁니다.

요청 핸들러가 예외를 던지거나 반환한 Promise가 거부되면 에러 응답을 보냅니다. 등록된 핸들러가 없을 때도 에러 응답을 보내며, 요청한 쪽은 에러 응답이 도착하는 즉시 `HANDLER_ERROR`를 받습니다.

대기 중인 요청은 응답이나 에러 응답을 받거나, 전달에 실패하거나, 응답 기한이 지나거나, 연결이 종료되면 대기 목록에서 정리합니다. 상대가 구버전이고 `timeout`을 생략했다면 응답이 올 때까지 대기합니다.

## 고급 사용법

### TypeScript 제네릭 활용

완전한 타입 안전성을 위해 메시지 타입을 명시하세요. 아래 예시의 요청은 연결이 준비된 뒤에 보냅니다.

```typescript
// 메시지 타입 정의
type BridgeMessage =
  | { type: "getLocation"; payload?: never }
  | { type: "openCamera"; payload: { quality: number } }
  | { type: "saveData"; payload: { key: string; value: string } };

type BridgeResponse =
  | { type: "getLocation"; data: { lat: number; lng: number } }
  | { type: "openCamera"; data: { uri: string } }
  | { type: "saveData"; data: { success: boolean } };

// Native
const bridge = usePostMessageBridge<BridgeMessage, BridgeResponse>();

bridge.postMessage({
  message: { type: "getLocation" },
  onResponse: (res) => {
    if (res.type === "getLocation") {
      console.log(res.data.lat); // 타입 체크됨
    }
  },
});

// Web
const { request } = useBridge<BridgeMessage, BridgeResponse>();

request({
  requestMessage: { type: "openCamera", payload: { quality: 0.9 } },
  responseCallback: (res) => {
    if (res.type === "openCamera") {
      console.log(res.data.uri); // 타입 체크됨
    }
  },
});
```

### Strict Mode

Strict mode는 응답이 없을 때의 동작을 제어합니다.

**Native (WebviewWithBridge)**

`strictMode`의 기본값은 `true`입니다. 핸들러가 빈 값을 반환하면 브리지 내부에서 에러를 처리합니다. `console.error`로 출력한 뒤 상대에게 에러 응답을 보냅니다. `strictMode={false}`에서는 빈 값을 반환해도 응답을 한 번만 보냅니다.

```typescript
// strictMode가 true일 때는 응답을 반환합니다.
<WebviewWithBridge
  strictMode={true}
  onBridgeMessage={(message) => {
    return { success: true };
  }}
/>

// strictMode가 false일 때는 빈 응답을 보낼 수 있습니다.
<WebviewWithBridge
  strictMode={false}
  onBridgeMessage={(message) => {
    if (message.type === 'ping') {
      return { pong: true };
    }
  }}
/>
```

**Web (BridgeRequestListener)**

```typescript
// strictMode: false (기본값) - 경고만
<BridgeRequestListener
  strictMode={false}
  onRequest={(message) => {
    // 응답 선택적
  }}
/>

// strictMode: true - 에러 throw
<BridgeRequestListener
  strictMode={true}
  onRequest={(message) => {
    // 반드시 응답 반환
    return { received: true };
  }}
/>
```

### Middleware 사용

메시지 수신 시 공통 로직을 실행할 수 있습니다:

```typescript
<WebviewWithBridge
  middleware={(message) => {
    // 로깅
    console.log('[Bridge] Received:', message);

    // 분석
    analytics.track('bridge_message', { type: message.type });

    // 주의: middleware는 응답을 반환하지 않습니다
    // 응답은 onBridgeMessage에서만 처리됩니다
  }}
  onBridgeMessage={(message) => {
    return handleMessage(message);
  }}
/>
```

### Request Validator

웹에서 요청 메시지의 유효성을 검증할 수 있습니다:

```typescript
<BridgeRequestListener
  requestValidator={(message) => {
    // 필수 필드 검증
    if (!message?.type) return false;

    // 타입 검증
    const validTypes = ['getLocation', 'openCamera', 'saveData'];
    if (!validTypes.includes(message.type)) return false;

    // 페이로드 검증
    if (message.type === 'saveData') {
      return message.payload?.key !== undefined;
    }

    return true;
  }}
  onRequest={(message) => {
    // 유효성 검증을 통과한 메시지만 도착
    return handleValidMessage(message);
  }}
/>
```

### 비동기 응답 처리

`onBridgeMessage`는 동기/비동기 응답을 모두 지원합니다:

```typescript
<WebviewWithBridge
  onBridgeMessage={async (message) => {
    if (message.type === 'getPhoto') {
      // 비동기 작업
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        quality: 1,
      });

      if (!result.canceled) {
        return {
          success: true,
          uri: result.assets[0].uri
        };
      }

      return { success: false };
    }

    // 동기 응답
    return { success: true };
  }}
/>
```

## 디버깅 / 통신 관찰 (Inspector)

개발 중 브리지가 **언제·어느 방향으로·무엇을** 주고받는지, 요청↔응답이 얼마나 걸리는지(RTT), 무엇이 응답 없이 타임아웃되는지를 관찰할 수 있습니다.

- **런타임 토글**: `enableBridgeDebug()` 한 줄로 켜고 `disableBridgeDebug()`로 끕니다. 프로덕션 빌드를 강제로 바꾸지 않습니다.
- **평상시 오버헤드 0**: 구독자가 하나도 없으면 계측 지점은 즉시 반환합니다. 관찰을 켜지 않으면 성능에 영향이 없습니다.
- **통신을 깨지 않음**: 관찰 로직의 예외는 격리되어 브리지 통신에 영향을 주지 않습니다.
- **Native/Web 대칭**: 동일한 API가 양쪽 엔트리에서 export됩니다. 각 side는 자신의 송신(out)과 수신(in)을 모두 관찰하므로, 한쪽 로그만으로도 대화 전체를 재구성할 수 있습니다.

```typescript
// Native (React Native)
import { enableBridgeDebug } from '@geongyu/react-native-bridge/native';

// Web (Next.js 등)
import { enableBridgeDebug } from '@geongyu/react-native-bridge/web';
```

### 콘솔 로깅 — `enableBridgeDebug()` / `disableBridgeDebug()`

가장 간단한 사용법입니다. 개발 빌드에서만 켜세요.

```typescript
// Native (React Native)
if (__DEV__) {
  enableBridgeDebug();
}

// Web (Next.js 등)
if (process.env.NODE_ENV !== 'production') {
  enableBridgeDebug();
}

// 끄기
disableBridgeDebug();
```

콘솔에서 메시지 방향(→ 송신, ← 수신)과 이벤트 종류를 확인할 수 있습니다. 이벤트에 따라 RTT, body, 재전송 횟수 정보도 표시합니다.

```
→ [web] handshake:syn #a1b2
← [web] handshake:syn-ack #s3c4 (rtt 12ms)
→ [web] handshake:ack #b5d6
→ [web] request #C { type: 'pay' }
→ [web] retransmit #C (attempt 2)
← [web] ack #C (rtt 1012ms)
→ [web] request:timeout #C (rtt 30000ms)
← [web] late #R
```

### 옵션 — 커스텀 싱크와 body 마스킹

`enableBridgeDebug(options)`로 세부 동작을 조절합니다.

```typescript
interface BridgeDebugOptions {
  // 콘솔 대신 원하는 싱크로 이벤트 전달
  logger?: (event: BridgeEvent) => void;
  // 민감한 body를 로깅 전에 마스킹
  redactBody?: (body: unknown, event: BridgeEvent) => unknown;
}
```

**커스텀 싱크** — 콘솔 대신 인앱 패널·파일·원격 등 원하는 곳으로 이벤트를 보냅니다.

```typescript
enableBridgeDebug({
  logger: (event) => {
    myLogBuffer.push(event);
  },
});
```

**body 마스킹** — 토큰·개인정보 등 민감 필드를 로깅 전에 가립니다.

```typescript
enableBridgeDebug({
  redactBody: (body) => {
    if (body && typeof body === 'object' && 'token' in body) {
      return { ...body, token: '***' };
    }
    return body;
  },
});
```

브리지가 요청의 `timeout`을 기준으로 응답 기한 만료를 판정하고 `request:timeout` 이벤트를 보냅니다. 기존 `enableBridgeDebug({ timeoutMs })` 옵션에 값을 넘겨도 무시합니다.

### 저수준 이벤트 구독 — `onBridgeEvent()`

콘솔 없이 이벤트만 직접 구독합니다. 성능 메트릭 수집, 에러 리포팅, 인앱 오버레이/외부 devtools 같은 커스텀 도구의 기반입니다. 반환값을 호출하면 구독을 해제합니다.

```typescript
import { onBridgeEvent } from '@geongyu/react-native-bridge/web';

const unsubscribe = onBridgeEvent((event) => {
  // 응답 왕복시간을 메트릭으로
  if (event.kind === 'response' && event.rttMs != null) {
    metrics.timing('bridge.rtt', event.rttMs);
  }

  // 무응답 타임아웃을 에러로 리포팅
  if (event.kind === 'request:timeout') {
    reportError(`Bridge timeout: ${event.id}`, event.body);
  }
});

// 정리 (예: useEffect의 cleanup)
unsubscribe();
```

> `enableBridgeDebug`와 `onBridgeEvent`는 독립적입니다. 콘솔 로깅을 켜지 않아도 `onBridgeEvent`만으로 이벤트를 받을 수 있고, 함께 써도 됩니다. 구독자가 하나라도 있으면 관찰이 활성화됩니다.

### BridgeEvent 모델

구독 콜백과 커스텀 `logger`가 받는 메시지 이벤트의 필드입니다. `raw`에는 메시지 원본(`{ _id, ack, flag: { syn, ack? }, body?, error?, v? }`)이 담깁니다.

```typescript
interface BridgeEvent {
  side: 'native' | 'web';    // 이 이벤트를 관찰한 주체 (엔트리에 따라 고정)
  direction: 'out' | 'in';   // out=이 쪽에서 보냄, in=이 쪽에서 받음
  kind: BridgeEventKind;     // 아래 표 참조
  id: string;                // 메시지 고유 id (_id)
  ack: string | null;        // 응답이나 수신 확인이 가리키는 메시지 _id
  syn: 0 | 1;                // 핸드셰이크 SYN 플래그
  body?: unknown;            // 실제 페이로드
  at: number;                // 타임스탬프(ms)
  rttMs?: number;            // 이벤트에 해당하는 왕복 시간 또는 경과 시간(ms)
  raw: WebviewBridgeMessage; // 원본 메시지 전체
}
```

| `kind` | 의미 |
| --- | --- |
| `handshake:syn` / `handshake:syn-ack` / `handshake:ack` | 3-way Handshake의 각 단계 |
| `request` | 요청 전송/수신 |
| `response` | 요청에 대한 응답 (`rttMs` 포함) |
| `ack` | 요청 또는 응답의 수신 확인 |
| `retransmit` | 수신 확인을 받지 못해 재전송합니다. `attempt`는 전송 시도 횟수입니다. |
| `duplicate` | 같은 `_id`로 받은 중복 메시지를 버립니다. |
| `late` | 대기 중인 요청과 연결할 수 없는 응답을 버립니다. |
| `delivery:failed` | 세 번 전송한 뒤에도 수신 확인이 없어 전달 실패로 처리합니다. |
| `request:timeout` | 요청에 지정한 `timeout`이 지나 브리지가 응답 기한 만료로 처리합니다. |
| `connection:open` | 연결이 열렸을 때 발생하며 `peerVersion`을 포함합니다. |
| `connection:close` | 연결이 종료됐을 때 발생하며 `reason`을 포함합니다. |
| `drop:no-transport` | 전송 수단이 없어 메시지를 보내지 못했습니다. |
| `drop:not-open` | 연결이 준비되기 전에 받은 요청을 버립니다. |
| `drop:malformed` | 형식이 올바르지 않은 메시지를 버립니다. |
| `unknown` | 분류할 수 없는 메시지 |

## 문제 해결

### 메시지를 보내기 전에 연결이 준비됐는지 확인합니다

```typescript
// Native
<WebviewWithBridge
  onReadyToMessage={() => {
    console.log('Handshake 완료 - 이제 메시지 전송 가능');
  }}
/>
```

핸드셰이크가 완료되기 전에 보낸 요청은 전송 없이 `NOT_CONNECTED`로 끝납니다. 웹에서는 `isReady`가 `true`일 때, 앱에서는 `onReadyToMessage` 콜백 이후에 요청을 보내세요.

로그에서 `handshake:syn`, `handshake:syn-ack`, `handshake:ack`가 순서대로 출력되는지 확인하세요. [통신 관찰(Inspector)](#디버깅--통신-관찰-inspector)

```typescript
enableBridgeDebug();
```

### 응답이 없을 때 에러 코드와 대기 요청을 확인합니다

1. 웹의 `onErrorCallback` 또는 앱의 `onError`에서 `error.code`를 확인합니다. `NOT_CONNECTED`면 연결이 준비될 때까지 기다리고, `CONNECTION_CLOSED`면 새 연결이 준비됐는지 확인합니다. `DELIVERY_FAILED`면 수신 확인이 오지 않은 경우이고, `RESPONSE_TIMEOUT`이면 응답 기한이 지난 경우입니다. `HANDLER_ERROR`면 `error.message`에서 상대 핸들러의 오류를 확인합니다.
2. 요청이 아직 대기 중인지 확인하려면 웹에서 `getBridgeSnapshot()`을 호출하고, 앱에서 `getBridgeSnapshot(ref)`를 호출합니다. `state`에서 연결 상태를 확인한 뒤 `peerVersion`에서 상대가 수신 확인을 지원하는 버전인지 확인합니다.
3. `pending`에서 요청 ID를 찾습니다. 양쪽이 새 버전일 때 `delivered`가 `false`이면 수신 확인을 기다리는 중이므로 `attempts`를 확인합니다. `true`이면 상대가 요청을 받은 상태이므로 `ageMs`와 요청에 지정한 `timeout`을 확인합니다. 요청이 목록에 없으면 에러 콜백과 디버그 이벤트에서 종료 원인을 확인합니다. [통신 관찰(Inspector)](#디버깅--통신-관찰-inspector)

### 타입 에러가 발생해요

제네릭 타입을 명시적으로 지정하세요:

```typescript
// Bad
const { request } = useBridge();
request({ requestMessage: { type: "test" } }); // 타입 any

// Good
interface Request {
  type: string;
}
interface Response {
  success: boolean;
}

const { request } = useBridge<Request, Response>();
request({
  requestMessage: { type: "test" }, // 타입 체크됨
  responseCallback: (res) => {
    console.log(res.success); // 자동완성 지원
  },
});
```

### Android에서 메시지가 수신되지 않아요

Android는 `document.addEventListener('message')`를 사용하고, iOS는 `window.addEventListener('message')`를 사용합니다.

`BridgeRequestListener`와 `useBridge`는 이를 자동으로 처리하므로, 직접 리스너를 등록하지 마세요.

### 응답이 없는데 에러가 발생해요

앱의 `strictMode`가 `true`이면 핸들러가 빈 값을 반환할 때 콘솔에 에러를 출력하고 상대에게 에러 응답을 보냅니다. 빈 응답을 허용하려면 `strictMode={false}`를 지정하고, 값이 필요하면 모든 분기에서 응답을 반환하세요.

```typescript
// 옵션 1: Strict mode 비활성화
<WebviewWithBridge strictMode={false} />

// 옵션 2: 모든 경우에 응답 반환
<WebviewWithBridge
  onBridgeMessage={(message) => {
    switch (message.type) {
      case 'ping':
        return { pong: true };
      default:
        return { error: 'Unknown message type' };
    }
  }}
/>
```

## 알려진 제한사항

- **Handshake 필수**: 웹뷰가 로드되고 Handshake가 완료되어야 통신 가능합니다
- **JSON 직렬화**: 모든 메시지는 JSON으로 직렬화되므로, 함수나 Symbol은 전달할 수 없습니다
- `DELIVERY_FAILED`나 `RESPONSE_TIMEOUT`이 발생해도 상대가 요청을 실행했을 수 있습니다. 한 번만 실행해야 하는 동작은 호출하는 쪽에서 상태를 조회하거나 멱등 키를 사용하세요.
- 중복 실행 방지는 같은 `_id`의 메시지를 처음 받은 뒤 10초 동안 보장합니다.
- 새 웹과 구버전 앱을 사용하면 웹 페이지를 다시 로드한 뒤 핸드셰이크가 되지 않는 구버전 앱의 문제가 계속 발생합니다.

## 라이선스

[MIT](./LICENSE) © geongyu

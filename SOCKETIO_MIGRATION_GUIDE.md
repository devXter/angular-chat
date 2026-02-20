# Socket.IO Direct Migration - Implementation Summary

**Date:** 2026-02-16
**Status:** ✅ Complete
**Angular Version:** 18.2
**Architecture:** Standalone Components + Angular Signals

---

## Overview

This migration removes the Android native Socket.IO bridge (ChatSocketManager in Kotlin) and implements direct Socket.IO client communication from Angular using `socket.io-client` library.

### Before (Android Native Bridge)
```
Angular → window.Android.* → ChatSocketManager (Kotlin) → Socket.IO → BFF
```

### After (Direct Connection)
```
Angular → ChatSocketService → Socket.IO → BFF
```

---

## Files Created

### 1. `/src/app/models/chat.models.ts` (NEW)
Shared TypeScript interfaces for chat domain models:
- `ChatMessage` - Message entity matching BFF contract
- `ChatConnectedData` - Connection acknowledgment data
- `ChatUser` - User join/leave data
- `ChatHistoryData` - Chat history response
- `ChatError` - Error response
- `ConnectionStatus` - Type for connection state

**Purpose:** Centralize type definitions for reuse across services and components.

### 2. `/src/app/services/chat-socket.service.ts` (NEW)
Angular service providing Socket.IO client functionality with **Angular Signals** for reactive state:

**Reactive State (Signals):**
- `connected = signal<boolean>(false)` - Connection status
- `connectionStatus = signal<ConnectionStatus>('disconnected')` - Detailed status
- `messages = signal<ChatMessage[]>([])` - Chat messages array
- `botTyping = signal<boolean>(false)` - Bot typing indicator

**Public Methods:**
- `connect(url: string, userId?: string)` - Establish Socket.IO connection
- `disconnect()` - Close connection
- `joinRoom(roomId, userId, nickname)` - Join chat room
- `leaveRoom(roomId)` - Leave chat room
- `sendMessage(roomId, content, type)` - Send message (with optimistic update)
- `getHistory(roomId, limit)` - Fetch message history
- `addSystemMessage(text)` - Add system notification

**Socket.IO Event Listeners:**
- Connection: `connect`, `disconnect`, `reconnect_attempt`, `reconnect`, `reconnect_failed`
- Chat: `chat:connected`, `chat:new_message`, `chat:bot_response`, `chat:user_joined`, `chat:user_left`, `chat:history`, `chat:error`

**Key Features:**
- Optimistic UI updates (user messages added immediately)
- Automatic deduplication (skip own messages from server broadcast)
- System messages for connection events
- Bot typing indicator management
- WebSocket transport with polling fallback

---

## Files Modified

### 3. `/src/app/services/native-bridge.service.ts`
**Changes:**
- Removed local chat interface definitions (moved to `chat.models.ts`)
- Imports chat types from `../models/chat.models`
- Chat bridge methods remain but are no longer called by ChatComponent
- Speech recognition and camera methods unchanged

**Purpose:** Maintain speech and camera bridge functionality while chat migrates to Socket.IO.

### 4. `/src/app/components/chat/chat.component.ts`
**Major Refactoring:**

**Removed:**
- Internal `ChatMessage` interface (replaced with `BridgeChatMessage` from models)
- `messages: ChatMessage[]` array (now `chatSocket.messages()` signal)
- `isBotTyping: boolean` (now `chatSocket.botTyping()` signal)
- `isChatConnected: boolean` (now `chatSocket.connected()` signal)
- All chat-related Observable subscriptions from `setupNativeBridgeListeners()`
- Helper methods: `addSystemMessage()`, `addMessageFromBridge()`, `loadHistoricalMessages()`

**Added:**
- `ChatSocketService` injection in constructor
- `CHAT_SERVER_URL = 'http://localhost:8080'` - configurable Socket.IO server
- Direct `chatSocket.connect()` call in `initializeChat()`
- Direct `chatSocket.sendMessage()` calls in `sendMessage()` and `sendImageMessage()`

**Updated Methods:**
- `ngOnDestroy()` - Calls `chatSocket.disconnect()` instead of native bridge
- `sendMessage()` - Uses `chatSocket.sendMessage()` with optimistic update
- `sendImageMessage()` - Uses `chatSocket.sendMessage()` for image data URLs
- `onMicrophoneClick()`, `toggleAttachmentMenu()` - Check `chatSocket.botTyping()` signal
- `getImageSrc()` - Updated to handle `BridgeChatMessage` with data URLs
- `trackByMessageId()` - Updated parameter type to `BridgeChatMessage`

**Kept Unchanged:**
- Speech recognition logic (still uses `NativeBridgeService`)
- Camera/gallery logic (still uses `NativeBridgeService`)
- Auto-scroll logic
- UI state management (`inputText`, `isListening`, `showAttachmentMenu`)

### 5. `/src/app/components/chat/chat.component.html`
**Template Updates:**

**Messages Loop:**
```html
<!-- Before -->
@for (message of messages; track trackByMessageId($index, message))

<!-- After -->
@for (message of chatSocket.messages(); track trackByMessageId($index, message))
```

**Message Properties:**
```html
<!-- Before -->
[class.user]="message.sender === 'user'"
<p>{{ message.text }}</p>

<!-- After -->
[class.user]="message.senderType === 'user'"
<p>{{ message.content }}</p>
```

**Image Handling:**
```html
<!-- Before -->
@if (message.image)

<!-- After -->
@if (message.type === 'image')
```

**Bot Typing Indicator:**
```html
<!-- Before -->
[class.bot-typing]="isBotTyping"
{{ isBotTyping ? 'Esperando...' : 'Escribe...' }}

<!-- After -->
[class.bot-typing]="chatSocket.botTyping()"
{{ chatSocket.botTyping() ? 'Esperando...' : 'Escribe...' }}
```

---

## Communication Flow

### Sending a Message

```typescript
// 1. User types and presses send
sendMessage() {
  this.chatSocket.sendMessage(this.ROOM_ID, text, 'text');
  // ↓
  // 2. ChatSocketService optimistic update (immediate UI)
  this.messages.update(msgs => [...msgs, optimisticMessage]);

  // 3. Emit to Socket.IO server
  this.socket.emit('chat:send_message', { roomId, content, type });

  // 4. Set bot typing indicator
  this.botTyping.set(true);
}
```

### Receiving Messages

```typescript
// Server broadcasts 'chat:new_message'
this.socket.on('chat:new_message', (message: ChatMessage) => {
  // Skip if it's our own message (already added optimistically)
  if (message.senderId === this.currentUserId) return;

  // Add to messages array
  this.messages.update(msgs => [...msgs, message]);
  this.botTyping.set(false);
});
```

### Receiving Bot Response

```typescript
// Server emits 'chat:bot_response' after 300ms delay
this.socket.on('chat:bot_response', (message: ChatMessage) => {
  this.messages.update(msgs => [...msgs, message]);
  this.botTyping.set(false); // Clear typing indicator
});
```

---

## Configuration

### Server URL

Update in `chat.component.ts`:
```typescript
private readonly CHAT_SERVER_URL = 'http://localhost:8080';
```

**For different environments:**
- Local development: `http://localhost:8080`
- Development BFF: `http://192.168.1.100:8080`
- UAT (Null Platform): `https://derivator-ia-bff-any-chat-app-poc-uat-chile-azure-eastus-zdtza.bfcl-np-atencion-digital-preprod.fif.tech`
- Kong Gateway: `https://gateway-apis-bfcl-ingress-uat-uat-chile-azure-eastus-2-wyxfy.bfcl-np-atencion-digital-preprod.fif.tech/chat`

### Transport Configuration

In `chat-socket.service.ts`:
```typescript
this.socket = io(url + '/chat', {
  transports: ['websocket', 'polling'], // Try WebSocket first, fallback to polling
  reconnectionAttempts: 5,
  reconnectionDelay: 1000,
  timeout: 10000
});
```

---

## Testing

### Development Server

```bash
cd angular-chat
npm install  # Ensure socket.io-client is installed
npm start    # Runs on http://localhost:4200
```

**Browser Console Logs:**
```
[ChatComponent] Initializing chat...
[ChatSocketService] Connecting to http://localhost:8080/chat
[ChatSocketService] Connected to server
[ChatSocketService] Chat connected: { socketId: '...', timestamp: '...' }
[ChatComponent] Sending message: Hola
[ChatSocketService] Sending text message to room room-default
[ChatSocketService] Bot response received: { ... }
```

### BFF Backend

Ensure BFF is running:
```bash
# Simple POC
cd bff-chat
npm run start:dev  # Port 3000

# OR Bank archetype
cd derivator-ia-bff-any-app-poc
npm run start:dev  # Port 8080
```

### Chrome DevTools

1. Open DevTools → Network tab
2. Filter by "WS" to see WebSocket frames
3. Or filter by "XHR" to see polling requests (if WebSocket unavailable)
4. Check messages being sent/received in real-time

---

## Breaking Changes

### For Android Native Bridge

The following Android methods are **NO LONGER CALLED** from Angular:
- `window.Android.connectToChat()`
- `window.Android.disconnectFromChat()`
- `window.Android.isChatConnected()`
- `window.Android.joinChatRoom()`
- `window.Android.leaveChatRoom()`
- `window.Android.sendChatMessage()`
- `window.Android.getChatHistory()`

**These methods remain available** but unused:
- Speech recognition methods (still used)
- Camera/gallery methods (still used)
- Toast/logging methods (still used)

**Android callbacks NO LONGER TRIGGERED:**
- `window.onChatConnected()`
- `window.onChatDisconnected()`
- `window.onChatNewMessage()`
- `window.onChatBotResponse()`
- etc.

### Migration Path for Native

If you need to revert to native bridge:
1. Remove `ChatSocketService` injection from `chat.component.ts`
2. Restore `isChatConnected`, `messages`, `isBotTyping` component properties
3. Restore `setupNativeBridgeListeners()` chat subscriptions
4. Change `sendMessage()` to call `nativeBridge.sendChatMessage()`
5. Revert template to use component properties instead of signals

---

## Advantages of Direct Socket.IO

1. **Simpler Architecture:** No Android intermediary, direct WebSocket/polling
2. **Faster Development:** Test chat in browser without Android build
3. **Better Debugging:** Chrome DevTools WebSocket inspection
4. **Optimistic Updates:** Instant UI feedback before server acknowledgment
5. **Angular Signals:** Reactive state without RxJS complexity
6. **Cross-Platform:** Same code works in web, Ionic, Cordova, Capacitor

---

## Future Enhancements

### Environment Configuration

Replace hardcoded URL with Angular environment files:

```typescript
// src/environments/environment.ts
export const environment = {
  production: false,
  chatServerUrl: 'http://localhost:8080'
};

// chat.component.ts
import { environment } from '../../environments/environment';

private readonly CHAT_SERVER_URL = environment.chatServerUrl;
```

### Error Handling

Add retry logic for failed connections:

```typescript
// chat-socket.service.ts
this.socket.on('connect_error', (error: Error) => {
  console.error('[ChatSocketService] Connection error:', error);
  this.chatSocket.addSystemMessage(`Error de conexión: ${error.message}`);

  // Retry after 5 seconds
  setTimeout(() => this.connect(this.lastUrl), 5000);
});
```

### Message Acknowledgments

Track message delivery status:

```typescript
// Send with acknowledgment
this.socket.emit('chat:send_message', payload, (ack: { messageId: string }) => {
  console.log('Message delivered:', ack.messageId);
  // Update message status from "sending" to "sent"
});
```

### Typing Indicators

Show when other users are typing:

```typescript
// Send typing event
onInputChange() {
  this.socket.emit('chat:typing', { roomId: this.ROOM_ID, userId: this.USER_ID });
}

// Receive typing event
this.socket.on('chat:user_typing', (user: ChatUser) => {
  this.usersTyping.update(users => [...users, user.userId]);
});
```

---

## Dependencies

**Added:**
- `socket.io-client` v4.8.3 (already in package.json)

**No changes required to:**
- Angular dependencies
- TypeScript configuration
- Build configuration

---

## Build Output

```bash
npm run build

✔ Building...
Initial chunk files | Names     |  Raw size | Estimated transfer size
main.js             | main      | 245.69 kB |                65.54 kB  ← Includes Socket.IO client
polyfills.js        | polyfills |  34.52 kB |                11.28 kB
styles.css          | styles    | 821 bytes |               821 bytes

Application bundle generation complete.
```

**Bundle size:** +~30KB (Socket.IO client library)

---

## Troubleshooting

### Connection Timeout

**Symptom:** `[ChatSocketService] Connection timeout`

**Solutions:**
1. Check BFF is running: `curl http://localhost:8080/health`
2. Verify CORS enabled in BFF (`src/main.ts` or `src/server.ts`)
3. Check firewall/network rules
4. Increase timeout in `connect()` options

### CORS Errors

**Symptom:** Browser console shows CORS policy errors

**Solution:** Enable CORS in BFF backend:

```typescript
// bff-chat/src/main.ts
app.enableCors({
  origin: '*', // Or specific origins
  credentials: true
});
```

### Messages Not Appearing

**Symptom:** Messages sent but not displayed

**Checks:**
1. Open DevTools → Network → WS to see WebSocket frames
2. Check `chatSocket.messages()` signal value in component
3. Verify `trackByMessageId()` returns unique IDs
4. Check template uses `chatSocket.messages()` not local `messages` array

### Bot Not Responding

**Symptom:** User messages appear, bot never responds

**Checks:**
1. BFF logs show `SendMessageUseCase` execution
2. `chat:bot_response` event emitted by server
3. `botTyping` signal cleared when response arrives
4. Bot response has correct `senderType: 'bot'`

---

## Related Documentation

- Socket.IO Client Docs: https://socket.io/docs/v4/client-api/
- Angular Signals Guide: https://angular.io/guide/signals
- BFF Chat Architecture: `../../bff-chat/README.md`
- Native Bridge Spec: `../../CLAUDE.md` (Bridge API Contract section)

---

**Migration completed successfully! ✅**

All chat functionality now runs through direct Socket.IO connection from Angular, with speech recognition and camera features still using the native bridge.

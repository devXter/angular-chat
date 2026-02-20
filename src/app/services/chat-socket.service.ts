import { Injectable, signal } from '@angular/core';
import { io, Socket } from 'socket.io-client';
import {
  ChatMessage,
  ChatConnectedData,
  ChatUser,
  ChatHistoryData,
  ChatError,
  ConnectionStatus,
  PendingMessage,
  ButtonItem,
  ListItem
} from '../models/chat.models';

/**
 * ChatSocketService
 *
 * Angular service that encapsulates Socket.IO client for real-time chat communication.
 * Uses Angular Signals for reactive state management instead of RxJS Observables.
 *
 * Architecture:
 * - Direct Socket.IO connection from Angular (no Android native bridge)
 * - Reactive state with Angular Signals
 * - Event-driven communication with BFF backend
 * - Optimistic UI updates for sent messages
 *
 * Socket.IO Events:
 * Client -> Server:
 *   - chat:join_room
 *   - chat:leave_room
 *   - chat:send_message
 *   - chat:get_history
 *
 * Server -> Client:
 *   - connect / disconnect / reconnect_attempt
 *   - chat:connected
 *   - chat:new_message
 *   - chat:bot_response
 *   - chat:user_joined
 *   - chat:user_left
 *   - chat:history
 *   - chat:error
 */
@Injectable({
  providedIn: 'root'
})
export class ChatSocketService {

  // ========================================
  // REACTIVE STATE (Angular Signals)
  // ========================================

  /**
   * Socket.IO connection status
   */
  public readonly connected = signal<boolean>(false);

  /**
   * Detailed connection status
   */
  public readonly connectionStatus = signal<ConnectionStatus>('disconnected');

  /**
   * Array of chat messages (immutable updates)
   */
  public readonly messages = signal<ChatMessage[]>([]);

  /**
   * Bot typing indicator (shows when bot is processing a response)
   */
  public readonly botTyping = signal<boolean>(false);

  /**
   * Current room ID assigned by server
   */
  public readonly currentRoomId = signal<string | null>(null);

  /**
   * Queue of messages pending delivery (sent while disconnected)
   */
  public readonly pendingMessages = signal<PendingMessage[]>([]);

  /**
   * Whether the current user has successfully joined a room.
   * Reset to false on every disconnect so the join-room effect in ChatComponent
   * fires again on reconnection, eliminating the race condition in autoRejoinRoom().
   */
  public readonly joinedRoom = signal<boolean>(false);

  // ========================================
  // PRIVATE STATE
  // ========================================

  private static readonly PENDING_MESSAGE_TIMEOUT_MS = 30_000;
  private static readonly SESSION_KEY = 'chat_session';

  private socket: Socket | null = null;
  private currentUserId: string | null = null;
  private currentNickname: string | null = null;
  private currentSection: string | null = null;

  constructor() {
    console.log('[ChatSocketService] Service initialized');
  }

  // ========================================
  // SESSION PERSISTENCE
  // ========================================

  /**
   * Save active session to sessionStorage.
   * Called after room is assigned so the session can be restored after page reload.
   */
  private persistSession(): void {
    const roomId = this.currentRoomId();
    if (!this.currentUserId || !roomId) return;
    sessionStorage.setItem(ChatSocketService.SESSION_KEY, JSON.stringify({
      userId: this.currentUserId,
      nickname: this.currentNickname,
      roomId,
      section: this.currentSection
    }));
  }

  /**
   * Clear saved session from sessionStorage.
   * Called only when user explicitly closes the chat (not on disconnect/page unload).
   */
  public clearSession(): void {
    sessionStorage.removeItem(ChatSocketService.SESSION_KEY);
  }

  /**
   * Get saved session from sessionStorage (if any).
   * Used by AppComponent and ChatComponent to detect a session restore after page reload.
   */
  public getSavedSession(): { userId: string; nickname: string; roomId: string; section?: string } | null {
    const raw = sessionStorage.getItem(ChatSocketService.SESSION_KEY);
    if (!raw) return null;
    try { return JSON.parse(raw); } catch { return null; }
  }

  // ========================================
  // PUBLIC METHODS
  // ========================================

  /**
   * Connect to Socket.IO server
   * @param url - Base URL of the server (e.g., 'http://localhost:8080')
   * @param userId - Current user ID for optimistic updates
   */
  public connect(url: string, userId?: string): void {
    if (this.socket?.connected) {
      console.warn('[ChatSocketService] Already connected, disconnecting first');
      this.disconnect();
    }

    console.log(`[ChatSocketService] Connecting to ${url}/chat`);
    this.currentUserId = userId || null;

    // Create Socket.IO client with WebSocket transport
    this.socket = io(url + '/chat', {
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,  // Never stop trying (like WhatsApp/Telegram)
      reconnectionDelay: 1000,
      reconnectionDelayMax: 10000,     // Cap exponential backoff at 10s
      timeout: 10000
    });

    this.setupSocketListeners();
  }

  /**
   * Disconnect from Socket.IO server and clean up all state.
   * Safe to call even when already disconnected or offline.
   * After disconnect(), Socket.IO will NOT attempt reconnection.
   */
  public disconnect(): void {
    if (this.socket) {
      console.log('[ChatSocketService] Disconnecting from server');
      this.socket.disconnect();
      this.socket = null;
    }

    // Reset all state
    this.connected.set(false);
    this.connectionStatus.set('disconnected');
    this.botTyping.set(false);
    this.currentRoomId.set(null);
    this.joinedRoom.set(false);
    this.messages.set([]);
    this.pendingMessages.set([]);
    this.currentUserId = null;
    this.currentNickname = null;
    this.currentSection = null;
  }

  /**
   * Join a chat room
   * @param userId - User identifier
   * @param nickname - Display name for the user
   * @param roomId - (Optional) Room identifier - if not provided, server assigns one
   * @param section - (Optional) Section context (e.g. 'TEF', 'Reclamos') sent to BFF for greeting generation
   */
  public joinRoom(userId: string, nickname: string, roomId?: string, section?: string): void {
    if (!this.socket?.connected) {
      console.error('[ChatSocketService] Cannot join room: not connected');
      return;
    }

    // Save credentials for reconnection
    this.currentUserId = userId;
    this.currentNickname = nickname;
    this.currentSection = section ?? null;

    const payload: Record<string, string> = { userId, nickname };
    if (roomId) payload['roomId'] = roomId;
    if (section) payload['section'] = section;

    console.log(`[ChatSocketService] Joining room as ${nickname} (${userId})${roomId ? ' in ' + roomId : ' (server-assigned)'}${section ? ' [section: ' + section + ']' : ''}`);
    this.socket.emit('chat:join_room', payload);
  }

  /**
   * Leave a chat room
   * @param roomId - (Optional) Room identifier - uses currentRoomId if not provided
   */
  public leaveRoom(roomId?: string): void {
    const targetRoom = roomId || this.currentRoomId();
    if (!this.socket?.connected || !targetRoom) {
      console.error('[ChatSocketService] Cannot leave room: not connected or no room');
      return;
    }

    console.log(`[ChatSocketService] Leaving room ${targetRoom}`);
    this.socket.emit('chat:leave_room', { roomId: targetRoom });
    this.currentRoomId.set(null);
  }

  /**
   * Send a text or image message to the chat room.
   * Uses the new BFF contract: { roomId, message: { type, text } }
   * Falls back to legacy format for image/audio types that the BFF may still accept.
   *
   * @param content - Message content (text string or image data URL)
   * @param type - Message type (text, image, audio)
   */
  public sendMessage(content: string, type: 'text' | 'image' | 'audio' = 'text'): void {
    const roomId = this.currentRoomId();
    if (!roomId) {
      console.error('[ChatSocketService] Cannot send message: no room assigned');
      return;
    }

    // Optimistic update: add to UI immediately regardless of connection.
    // Uses the new MessagePayload format so the template renders it correctly.
    if (this.currentUserId) {
      const optimisticMessage: ChatMessage = {
        id: 'temp-' + Date.now(),
        senderId: this.currentUserId,
        senderType: 'user',
        roomId,
        timestamp: new Date().toISOString(),
        // New format
        message: { type, text: type === 'text' ? content : undefined },
        // Legacy shim so getImageSrc() still works for image type
        content,
        type
      };
      this.messages.update(msgs => [...msgs, optimisticMessage]);
    }

    if (!this.socket?.connected) {
      // Queue message for later delivery
      console.warn('[ChatSocketService] Offline: queuing message for later delivery');
      const pending: PendingMessage = {
        id: 'pending-' + Date.now(),
        content,
        type,
        roomId,
        queuedAt: Date.now(),
        status: 'queued'
      };
      this.pendingMessages.update(msgs => [...msgs, pending]);
      this.addSystemMessage('Mensaje en cola (sin conexion)');
      return;
    }

    // Emit using new BFF contract format
    const payload = type === 'text'
      ? { roomId, message: { type: 'text', text: content } }
      : { roomId, content, type };  // legacy format for image/audio

    console.log(`[ChatSocketService] Sending ${type} message to room ${roomId}`);
    this.socket.emit('chat:send_message', payload);
    this.botTyping.set(true);
  }

  /**
   * Send a button interaction reply to the BFF.
   * Emitted when the user taps a button inside a 'button' or 'card' message.
   *
   * @param button - The button that was tapped (id + title)
   */
  public sendButtonResponse(button: ButtonItem): void {
    const roomId = this.currentRoomId();
    if (!roomId) {
      console.error('[ChatSocketService] Cannot send button response: no room assigned');
      return;
    }
    if (!this.socket?.connected) {
      console.warn('[ChatSocketService] Cannot send button response: not connected');
      return;
    }

    // Optimistic update so the user sees what they selected
    if (this.currentUserId) {
      const optimisticMessage: ChatMessage = {
        id: 'temp-btn-' + Date.now(),
        senderId: this.currentUserId,
        senderType: 'user',
        roomId,
        timestamp: new Date().toISOString(),
        message: { type: 'button', button: { buttonList: [button] } },
        content: button.title,
        type: 'text'
      };
      this.messages.update(msgs => [...msgs, optimisticMessage]);
    }

    const payload = {
      roomId,
      message: {
        type: 'button',
        button: { id: button.id, title: button.title }
      }
    };

    console.log(`[ChatSocketService] Sending button response: ${button.id} - ${button.title}`);
    this.socket.emit('chat:send_message', payload);
    this.botTyping.set(true);
  }

  /**
   * Send a list selection reply to the BFF.
   * Emitted when the user selects an item in a 'list' message and confirms.
   *
   * @param selectedItem - The item that was selected (id + title)
   */
  public sendListResponse(selectedItem: ListItem): void {
    const roomId = this.currentRoomId();
    if (!roomId) {
      console.error('[ChatSocketService] Cannot send list response: no room assigned');
      return;
    }
    if (!this.socket?.connected) {
      console.warn('[ChatSocketService] Cannot send list response: not connected');
      return;
    }

    // Optimistic update
    if (this.currentUserId) {
      const optimisticMessage: ChatMessage = {
        id: 'temp-list-' + Date.now(),
        senderId: this.currentUserId,
        senderType: 'user',
        roomId,
        timestamp: new Date().toISOString(),
        message: {
          type: 'list_reply',
          listReply: { selectedId: selectedItem.id, title: selectedItem.title }
        },
        content: selectedItem.title,
        type: 'text'
      };
      this.messages.update(msgs => [...msgs, optimisticMessage]);
    }

    const payload = {
      roomId,
      message: {
        type: 'list_reply',
        listReply: { selectedId: selectedItem.id, title: selectedItem.title }
      }
    };

    console.log(`[ChatSocketService] Sending list response: ${selectedItem.id} - ${selectedItem.title}`);
    this.socket.emit('chat:send_message', payload);
    this.botTyping.set(true);
  }

  /**
   * Get chat history for a room
   * @param limit - Maximum number of messages to retrieve (default: 50)
   */
  public getHistory(limit: number = 50): void {
    const roomId = this.currentRoomId();
    if (!this.socket?.connected || !roomId) {
      console.error('[ChatSocketService] Cannot get history: not connected or no room');
      return;
    }

    console.log(`[ChatSocketService] Getting history for room ${roomId} (limit: ${limit})`);
    this.socket.emit('chat:get_history', { roomId, limit });
  }

  /**
   * Add a system message to the chat (for notifications, status updates, etc.)
   * @param text - System message text
   */
  public addSystemMessage(text: string): void {
    const systemMessage: ChatMessage = {
      id: 'system-' + Date.now(),
      content: text,
      senderId: 'system',
      senderType: 'bot',
      roomId: 'system',
      timestamp: new Date().toISOString(),
      type: 'text',
      message: { type: 'text', text }
    };

    this.messages.update(msgs => [...msgs, systemMessage]);
  }

  /**
   * Add a bot greeting message to the chat (contextual welcome message)
   * @param text - Greeting text from bot
   */
  public addBotGreeting(text: string): void {
    const greeting: ChatMessage = {
      id: 'greeting-' + Date.now(),
      content: text,
      senderId: 'bot',
      senderType: 'bot',
      roomId: this.currentRoomId() || 'local',
      timestamp: new Date().toISOString(),
      type: 'text',
      message: { type: 'text', text }
    };

    this.messages.update(msgs => [...msgs, greeting]);
  }

  // ========================================
  // PRIVATE METHODS - Socket.IO Listeners
  // ========================================

  /**
   * Setup all Socket.IO event listeners
   */
  private setupSocketListeners(): void {
    if (!this.socket) return;

    // ========================================
    // CONNECTION LIFECYCLE EVENTS
    // ========================================

    this.socket.on('connect', () => {
      console.log('[ChatSocketService] Connected to server');
      this.connected.set(true);
      this.connectionStatus.set('connected');

      // Auto-rejoin on reconnection: if we have userId, nickname and roomId in memory,
      // this is a reconnection (not initial connect or page reload where these would be null).
      // Calling joinRoom() here is synchronous with socket.connected=true,
      // avoiding NgZone/effect scheduling issues.
      if (this.currentUserId && this.currentNickname && this.currentRoomId()) {
        console.log(`[ChatSocketService] Reconnection detected, auto-rejoining room ${this.currentRoomId()}`);
        this.joinRoom(
          this.currentUserId,
          this.currentNickname,
          this.currentRoomId()!,
          this.currentSection ?? undefined
        );
      }
    });

    this.socket.on('disconnect', (reason: string) => {
      console.log(`[ChatSocketService] Disconnected from server: ${reason}`);
      this.connected.set(false);
      this.connectionStatus.set('disconnected');
      this.botTyping.set(false); // Clear typing indicator on disconnect
      this.joinedRoom.set(false); // Must rejoin after reconnection
      this.addSystemMessage('Desconectado del servidor');
    });

    // Manager-level events (reconnect events live on socket.io, not socket)
    this.socket.io.on('reconnect_attempt', (attemptNumber: number) => {
      console.log(`[ChatSocketService] Reconnection attempt #${attemptNumber}`);
      this.connectionStatus.set('reconnecting');
      // Only show system message every 5 attempts to avoid flooding
      if (attemptNumber <= 3 || attemptNumber % 5 === 0) {
        this.addSystemMessage(`Reconectando... (intento ${attemptNumber})`);
      }
    });

    this.socket.io.on('reconnect', (attemptNumber: number) => {
      console.log(`[ChatSocketService] Reconnected after ${attemptNumber} attempts`);
      this.connected.set(true);
      this.connectionStatus.set('connected');
      this.addSystemMessage('Reconectado al servidor');
      // Room rejoin is handled by the effect in ChatComponent that watches
      // connected() && !joinedRoom(), avoiding the namespace-handshake race condition.
    });

    this.socket.io.on('reconnect_failed', () => {
      console.error('[ChatSocketService] Reconnection failed');
      this.connected.set(false);
      this.connectionStatus.set('disconnected');
      this.addSystemMessage('Error: No se pudo reconectar al servidor');
    });

    // ========================================
    // CHAT-SPECIFIC EVENTS
    // ========================================

    this.socket.on('chat:connected', (data: ChatConnectedData) => {
      console.log('[ChatSocketService] Chat connected:', data);
      this.addSystemMessage('Conectado al servidor de chat');
    });

    this.socket.on('chat:new_message', (raw: ChatMessage) => {
      console.log('[ChatSocketService] New message received:', raw);

      // Avoid duplicating our own messages (optimistic update already added them)
      if (raw.senderId === this.currentUserId) {
        console.log('[ChatSocketService] Skipping own message (already added optimistically)');
        return;
      }

      this.messages.update(msgs => [...msgs, this.normalizeMessage(raw)]);
      this.botTyping.set(false);
    });

    this.socket.on('chat:bot_response', (raw: ChatMessage) => {
      console.log('[ChatSocketService] Bot response received:', raw);
      this.messages.update(msgs => [...msgs, this.normalizeMessage(raw)]);
      this.botTyping.set(false); // Clear typing indicator
    });

    this.socket.on('chat:bot_typing', () => {
      console.log('[ChatSocketService] Bot typing started');
      this.botTyping.set(true);
    });

    this.socket.on('chat:bot_typing_stop', () => {
      console.log('[ChatSocketService] Bot typing stopped');
      this.botTyping.set(false);
    });

    this.socket.on('chat:user_joined', (user: ChatUser) => {
      console.log('[ChatSocketService] User joined:', user);

      // Capture assigned room ID when this is the current user
      if (user.userId === this.currentUserId) {
        this.currentRoomId.set(user.roomId);
        this.joinedRoom.set(true); // Room join confirmed by server
        this.persistSession();
        console.log(`[ChatSocketService] Room assigned by server: ${user.roomId}`);

        // Flush pending messages after successful room join
        if (this.pendingMessages().length > 0) {
          setTimeout(() => this.flushPendingMessages(), 500);
        }
        return;
      }

      if (user.userId !== this.currentUserId) {
        this.addSystemMessage(`${user.nickname} se unió a la sala`);
      }
    });

    this.socket.on('chat:user_left', (user: ChatUser) => {
      console.log('[ChatSocketService] User left:', user);

      if (user.userId !== this.currentUserId) {
        this.addSystemMessage(`${user.nickname} salió de la sala`);
      }
    });

    this.socket.on('chat:history', (data: ChatHistoryData) => {
      console.log(`[ChatSocketService] Chat history received: ${data.count} messages`);

      // Replace messages with history, preserving any pending (unsent) messages
      const pendingOptimistic = this.messages().filter(m => m.id.startsWith('temp-'));
      this.messages.set([...data.messages, ...pendingOptimistic]);
    });

    this.socket.on('chat:message_received', (data: { messageId: string }) => {
      console.log('[ChatSocketService] Message acknowledgment:', data.messageId);
      // Optional: Could update message status from "sending" to "sent"
    });

    this.socket.on('chat:room_updated', (data: { roomId: string; participants: string[] }) => {
      console.log('[ChatSocketService] Room updated:', data);
      // Optional: Could store participants list in a signal
    });

    this.socket.on('chat:error', (error: ChatError) => {
      console.error('[ChatSocketService] Chat error:', error);
      this.addSystemMessage(`Error: ${error.message}`);
      this.botTyping.set(false); // Clear typing indicator on error
    });

    // ========================================
    // GENERIC ERROR HANDLER
    // ========================================

    this.socket.on('connect_error', (error: Error) => {
      console.error('[ChatSocketService] Connection error:', error.message);
      this.connected.set(false);
      this.connectionStatus.set('disconnected');
    });

    this.socket.on('connect_timeout', () => {
      console.error('[ChatSocketService] Connection timeout');
    });
  }

  /**
   * Normalize an incoming ChatMessage to always have the `message` payload field set.
   *
   * The BFF may send either:
   *   - New format: { roomId, senderType, message: { type, text, ... }, timestamp }
   *   - Legacy format: { id, content, senderId, senderType, roomId, timestamp, type }
   *
   * After normalization every message has both `message` (new) and `content`/`type` (legacy)
   * so both template branches continue to work.
   */
  private normalizeMessage(raw: ChatMessage): ChatMessage {
    // Already in new format
    if (raw.message) {
      return raw;
    }

    // Legacy format: lift content + type into message payload
    return {
      ...raw,
      message: {
        type: (raw.type as any) ?? 'text',
        text: raw.content
      }
    };
  }

  /**
   * Flush pending messages queue after successful reconnection and rejoin.
   * Messages older than 30s are marked as failed.
   */
  private flushPendingMessages(): void {
    const pending = this.pendingMessages();
    if (pending.length === 0) return;

    const now = Date.now();
    const toSend: PendingMessage[] = [];
    const failed: PendingMessage[] = [];

    for (const msg of pending) {
      if (now - msg.queuedAt > ChatSocketService.PENDING_MESSAGE_TIMEOUT_MS) {
        failed.push({ ...msg, status: 'failed' });
      } else {
        toSend.push(msg);
      }
    }

    if (failed.length > 0) {
      this.addSystemMessage(`${failed.length} mensaje(s) no pudieron enviarse (timeout)`);
    }

    for (const msg of toSend) {
      if (this.socket?.connected) {
        console.log(`[ChatSocketService] Flushing queued message: ${msg.id}`);
        this.socket.emit('chat:send_message', {
          roomId: msg.roomId,
          content: msg.content,
          type: msg.type
        });
      }
    }

    // Clear the queue
    this.pendingMessages.set([]);

    if (toSend.length > 0) {
      this.addSystemMessage(`${toSend.length} mensaje(s) pendiente(s) enviado(s)`);
      this.botTyping.set(true);
    }
  }
}

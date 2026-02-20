/**
 * Chat domain models
 * Extracted from native-bridge.service.ts for shared use across services
 */

// ========================================
// INTERACTIVE MESSAGE PAYLOAD TYPES
// ========================================

/**
 * A single button item within any interactive message type
 */
export interface ButtonItem {
  id: string;
  title: string;
  style?: 'primary' | 'secondary';
}

/**
 * A single field row in a card message
 */
export interface CardField {
  label: string;
  value: string;
}

/**
 * A single selectable item in a list message
 */
export interface ListItem {
  id: string;
  title: string;
  description?: string;
}

/**
 * Payload for "button" message type (bot sends a prompt + action buttons)
 */
export interface ButtonPayload {
  message?: {
    title?: string;
    body?: string;
    footer?: string;
  };
  buttonList?: ButtonItem[];
}

/**
 * Payload for "card" message type (summary table with action buttons)
 */
export interface CardPayload {
  title: string;
  fields: CardField[];
  buttonList?: ButtonItem[];
}

/**
 * Payload for "list" message type (selectable list, WhatsApp style).
 * Tap on an item sends the selection immediately (no confirm button).
 */
export interface ListPayload {
  message: ListMessage;
  contentList: ContentList;
}

export interface ListMessage {
  title?: string;
  body: string;
  footer?: string;
}

export interface ContentList {
  title?: string;
  items: ListItem[];
}

/**
 * Payload for "list_reply" message type (user's selection from a list)
 */
export interface ListReplyPayload {
  selectedId: string;
  title: string;
}

// ========================================
// MESSAGE PAYLOAD UNION
// ========================================

/**
 * The inner message object sent by BFF.
 * Discriminated union via the "type" field.
 */
export interface MessagePayload {
  type: 'text' | 'image' | 'audio' | 'button' | 'card' | 'list' | 'list_reply';
  /** Used when type === 'text' */
  text?: string;
  /** Used when type === 'button' */
  button?: ButtonPayload;
  /** Used when type === 'card' */
  card?: CardPayload;
  /** Used when type === 'list' */
  list?: ListPayload;
  /** Used when type === 'list_reply' */
  listReply?: ListReplyPayload;
}

// ========================================
// CHAT MESSAGE (new + legacy)
// ========================================

/**
 * Chat message interface supporting both new BFF contract and legacy format.
 *
 * New format (BFF sends):
 *   { roomId, senderType, section?, message: MessagePayload, timestamp }
 *
 * Legacy format (kept for backwards compat with Socket.IO echo and optimistic updates):
 *   { id, content, senderId, senderType, roomId, timestamp, type }
 */
export interface ChatMessage {
  id: string;
  roomId: string;
  senderType: 'user' | 'bot' | 'IA';
  timestamp: string;

  // ---- New format fields ----
  /** Structured message payload (new BFF contract) */
  message?: MessagePayload;
  /** Section context (e.g. 'TEF', 'Reclamos') */
  section?: string;

  // ---- Legacy format fields (kept for backwards compatibility) ----
  /** @deprecated Use message.text instead */
  content?: string;
  /** @deprecated Use senderType for display logic */
  senderId?: string;
  /** @deprecated Use message.type instead */
  type?: 'text' | 'image' | 'audio';
}

// ========================================
// SUPPORTING TYPES
// ========================================

/**
 * Chat connection data received from server on successful connection
 */
export interface ChatConnectedData {
  socketId: string;
  timestamp: string;
}

/**
 * Chat user data for join/leave events
 */
export interface ChatUser {
  userId: string;
  nickname: string;
  roomId: string;
}

/**
 * Chat history response data
 */
export interface ChatHistoryData {
  roomId: string;
  messages: ChatMessage[];
  count: number;
}

/**
 * Chat error data
 */
export interface ChatError {
  code: string;
  message: string;
}

/**
 * Connection status type
 */
export type ConnectionStatus = 'connected' | 'disconnected' | 'reconnecting';

/**
 * Pending message queued during disconnection
 */
export interface PendingMessage {
  id: string;
  content: string;
  type: 'text' | 'image' | 'audio';
  roomId: string;
  queuedAt: number;
  status: 'queued' | 'sending' | 'failed';
}

import { Component, OnInit, OnDestroy, ViewChild, ElementRef, AfterViewChecked, output, input, Injector, effect } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Subject, takeUntil } from 'rxjs';
import { NativeBridgeService } from '../../services/native-bridge.service';
import { ChatSocketService } from '../../services/chat-socket.service';
import { ChatMessage as BridgeChatMessage, ButtonItem, ListItem } from '../../models/chat.models';

/**
 * ChatComponent
 *
 * A chat interface component that integrates with native Android features
 * through the NativeBridgeService.
 *
 * Features:
 * - Display chat messages in a scrollable list
 * - Text input for typing messages
 * - Microphone button for voice input (speech-to-text)
 * - Camera and gallery support for image attachments
 * - Socket.IO chat communication via Android native bridge
 * - Real-time bot responses from BFF
 * - Visual feedback during speech recognition
 */
@Component({
  selector: 'app-chat',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './chat.component.html',
  styleUrls: ['./chat.component.scss']
})
export class ChatComponent implements OnInit, OnDestroy, AfterViewChecked {

  @ViewChild('messagesContainer') private messagesContainer!: ElementRef;
  @ViewChild('messageInput') private messageInput!: ElementRef;

  // Input/Output for parent communication
  sectionName = input<string>('');
  closeRequested = output<void>();

  // UI state (non-chat)
  inputText: string = '';
  isListening: boolean = false;

  // Chat user configuration (simulates authenticated user)
  private readonly USER_ID = 'user-poc-001';
  private readonly USER_NICKNAME = 'Usuario Angular';

  // Attachment menu state
  showAttachmentMenu: boolean = false;

  /**
   * Tracks the ID of the currently selected radio item in a list message.
   * One selection per rendered list - keyed by message ID.
   */
  selectedListItems: Record<string, string> = {};

  /**
   * Tracks which interactive messages have already been submitted
   * so their buttons/radios are disabled after interaction.
   */
  submittedMessages: Set<string> = new Set();

  // For cleanup
  private destroy$ = new Subject<void>();

  // Auto-scroll flag
  private shouldScrollToBottom: boolean = false;

  // True when restoring from a saved session (page reload)
  private isSessionRestore = false;

  constructor(
    private nativeBridge: NativeBridgeService,
    public chatSocket: ChatSocketService,
    private injector: Injector
  ) {}

  ngOnInit(): void {
    this.setupNativeBridgeListeners();
    this.initializeChat();
  }

  ngAfterViewChecked(): void {
    if (this.shouldScrollToBottom) {
      this.scrollToBottom();
      this.shouldScrollToBottom = false;
    }
  }

  ngOnDestroy(): void {
    // Always clean up chat resources when component is destroyed.
    // leaveRoom() only emits if connected, disconnect() always cleans up the socket.
    this.chatSocket.leaveRoom();
    this.chatSocket.disconnect();

    this.destroy$.next();
    this.destroy$.complete();
  }

  /**
   * Initialize chat connection and join room
   */
  private initializeChat(): void {
    const savedSession = this.chatSocket.getSavedSession();
    this.isSessionRestore = !!savedSession;

    console.log(`[ChatComponent] Initializing chat...${this.isSessionRestore ? ' (session restore)' : ''}`);

    // Connect to chat server via Socket.IO (direct connection)
    this.chatSocket.connect(this.getServerUrl(), this.USER_ID);

    // Join on initial connection or page reload.
    // Reconnection is handled by ChatSocketService's connect handler (auto-rejoin).
    // This effect only fires when currentRoomId is null (fresh service, no room in memory).
    effect(() => {
      if (this.chatSocket.connected() && !this.chatSocket.joinedRoom() && !this.chatSocket.currentRoomId()) {
        const saved = this.chatSocket.getSavedSession();
        const roomId = saved?.roomId;
        const section = this.sectionName() || saved?.section;
        this.chatSocket.joinRoom(this.USER_ID, this.USER_NICKNAME, roomId, section);
      }
    }, { injector: this.injector });

    // On session restore: request history from server once room is assigned
    if (this.isSessionRestore) {
      effect(() => {
        if (this.chatSocket.currentRoomId()) {
          this.chatSocket.getHistory();
        }
      }, { injector: this.injector });
    }
  }

  /**
   * Setup listeners for native bridge events (speech and camera only)
   * Chat events are now handled by ChatSocketService via Signals
   */
  private setupNativeBridgeListeners(): void {
    // ========================================
    // SPEECH RECOGNITION LISTENERS
    // ========================================

    // Listen for speech recognition start
    this.nativeBridge.speechStart$
      .pipe(takeUntil(this.destroy$))
      .subscribe(() => {
        this.isListening = true;
        // Clear input to start fresh transcription
        this.inputText = '';
      });

    // Listen for partial/interim results
    // Update input field directly with partial results for real-time feedback
    this.nativeBridge.speechPartialResult$
      .pipe(takeUntil(this.destroy$))
      .subscribe((text: string) => {
        this.inputText = text;
      });

    // Listen for final speech result
    this.nativeBridge.speechResult$
      .pipe(takeUntil(this.destroy$))
      .subscribe((text: string) => {
        this.isListening = false;
        if (text && text.trim()) {
          // Place transcribed text in input for user to edit before sending
          this.inputText = text;

          // Focus the input field so user can immediately edit or send
          setTimeout(() => {
            if (this.messageInput?.nativeElement) {
              this.messageInput.nativeElement.focus();
            }
          }, 100);
        }
      });

    // Listen for speech recognition end
    this.nativeBridge.speechEnd$
      .pipe(takeUntil(this.destroy$))
      .subscribe(() => {
        this.isListening = false;
      });

    // Listen for speech recognition errors
    this.nativeBridge.speechError$
      .pipe(takeUntil(this.destroy$))
      .subscribe((error: string) => {
        this.isListening = false;
        this.nativeBridge.showToast(`Error: ${error}`);
      });

    // Listen for permission results
    this.nativeBridge.permissionResult$
      .pipe(takeUntil(this.destroy$))
      .subscribe((granted: boolean) => {
        if (granted) {
          // Permission granted, start speech recognition
          this.nativeBridge.startSpeechRecognition();
        } else {
          this.nativeBridge.showToast('Se requiere permiso de microfono para usar esta funcion');
        }
      });

    // ========================================
    // CAMERA/IMAGE LISTENERS
    // ========================================

    // Listen for image ready (from camera or gallery)
    this.nativeBridge.imageReady$
      .pipe(takeUntil(this.destroy$))
      .subscribe((imageData) => {
        console.log('[ChatComponent] Image ready, sending message');
        this.sendImageMessage(imageData.base64, imageData.mimeType);
        this.showAttachmentMenu = false;
      });

    // Listen for image errors
    this.nativeBridge.imageError$
      .pipe(takeUntil(this.destroy$))
      .subscribe((error: string) => {
        console.log(`[ChatComponent] Image error: ${error}`);
        this.nativeBridge.showToast(`Error: ${error}`);
        this.showAttachmentMenu = false;
      });

    // Listen for camera permission results
    this.nativeBridge.cameraPermissionResult$
      .pipe(takeUntil(this.destroy$))
      .subscribe((granted: boolean) => {
        if (!granted) {
          this.nativeBridge.showToast('Se requiere permiso de camara para usar esta funcion');
        }
      });
  }

  // NOTE: System message, message conversion, and history loading
  // are now handled directly by ChatSocketService via Signals.
  // No need for local methods here.

  /**
   * Handle microphone button click
   * Toggle functionality: starts/stops speech recognition
   */
  onMicrophoneClick(): void {
    console.log(`[ChatComponent] Microphone button clicked. isListening: ${this.isListening}`);

    // Prevent microphone use while bot is typing
    if (this.chatSocket.botTyping()) {
      this.nativeBridge.showToast('Espera a que el asistente termine de responder');
      return;
    }

    if (this.isListening) {
      // STOP recording if already listening (toggle off)
      console.log('[ChatComponent] Stopping speech recognition (user clicked stop)');
      this.nativeBridge.stopSpeechRecognition();
      this.isListening = false; // Update state immediately
      return;
    }

    // START recording (toggle on)
    const hasPermission = this.nativeBridge.checkMicrophonePermission();
    console.log(`[ChatComponent] Microphone permission: ${hasPermission}`);

    if (!hasPermission) {
      console.log('[ChatComponent] Requesting microphone permission');
      this.nativeBridge.requestMicrophonePermission();
    } else {
      console.log('[ChatComponent] Starting speech recognition');
      this.nativeBridge.startSpeechRecognition();
    }
  }

  /**
   * Send the current input text as a message via Socket.IO
   */
  sendMessage(): void {
    const text = this.inputText.trim();
    if (!text) {
      return;
    }

    // Check if chat is connected
    if (!this.chatSocket.connected()) {
      this.nativeBridge.showToast('No conectado al servidor de chat');
      return;
    }

    console.log('[ChatComponent] Sending message:', text);

    // Send message via Socket.IO service (optimistic update handled internally)
    this.chatSocket.sendMessage(text, 'text');

    // Clear input immediately for better UX
    this.inputText = '';

    // Trigger scroll to bottom after message is added
    this.shouldScrollToBottom = true;
  }

  /**
   * Handle Enter key press in input field
   */
  onKeyPress(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();

      // Only send if not blocked by bot typing
      if (!this.chatSocket.botTyping()) {
        this.sendMessage();
      }
    }
  }


  /**
   * Scroll to the bottom of the messages container
   */
  private scrollToBottom(): void {
    try {
      if (this.messagesContainer) {
        const container = this.messagesContainer.nativeElement;
        container.scrollTop = container.scrollHeight;
      }
    } catch (err) {
      console.error('Error scrolling to bottom:', err);
    }
  }

  /**
   * Toggle attachment menu (camera/gallery options)
   */
  toggleAttachmentMenu(): void {
    // Prevent attachment menu while bot is typing
    if (this.chatSocket.botTyping()) {
      this.nativeBridge.showToast('Espera a que el asistente termine de responder');
      return;
    }

    this.showAttachmentMenu = !this.showAttachmentMenu;
  }

  /**
   * Handle camera button click
   */
  onCameraClick(): void {
    console.log('[ChatComponent] Camera clicked');
    this.nativeBridge.openCamera();
    this.showAttachmentMenu = false;
  }

  /**
   * Handle gallery button click
   */
  onGalleryClick(): void {
    console.log('[ChatComponent] Gallery clicked');
    this.nativeBridge.openGallery();
    this.showAttachmentMenu = false;
  }

  /**
   * Send an image message to the chat via Socket.IO
   */
  private sendImageMessage(base64: string, mimeType: string): void {
    // Check if chat is connected
    if (!this.chatSocket.connected()) {
      this.nativeBridge.showToast('No conectado al servidor de chat');
      return;
    }

    console.log('[ChatComponent] Sending image message');

    // Create data URL from base64
    const imageDataUrl = `data:${mimeType};base64,${base64}`;

    // Send image as a message with type 'image'
    this.chatSocket.sendMessage(imageDataUrl, 'image');

    // Trigger scroll to bottom
    this.shouldScrollToBottom = true;
  }

  /**
   * Get image source URL from BridgeChatMessage (now coming from Socket.IO)
   * Handles data URLs embedded in message content (legacy) or message.text (new format)
   */
  getImageSrc(message: BridgeChatMessage): string {
    const src = message.content ?? message.message?.text ?? '';
    if (src.startsWith('data:')) {
      return src;
    }
    return '';
  }

  /**
   * Get the BFF server URL.
   * In native Android: reads from bridge (BuildConfig.SOCKET_URL).
   * In browser: falls back to localhost for development.
   */
  private getServerUrl(): string {
    if (this.nativeBridge.isNative()) {
      return (window as any).Android.getServerUrl();
    }
    return 'http://localhost:8080';
  }

  /**
   * Check if running in native environment
   */
  isNativeEnvironment(): boolean {
    return this.nativeBridge.isNative();
  }

  /**
   * Track messages by ID for ngFor optimization
   */
  trackByMessageId(index: number, message: BridgeChatMessage): string {
    return message.id;
  }

  // ========================================
  // MESSAGE TYPE HELPERS
  // ========================================

  /**
   * Resolve the effective message type for a given message.
   * Handles both new format (message.type) and legacy format (type on root).
   */
  getMessageType(message: BridgeChatMessage): string {
    return message.message?.type ?? message.type ?? 'text';
  }

  /**
   * Resolve the text to display for a message.
   * Returns message.message.text (new) or message.content (legacy).
   */
  getMessageText(message: BridgeChatMessage): string {
    return message.message?.text ?? message.content ?? '';
  }

  // ========================================
  // INTERACTIVE MESSAGE HANDLERS
  // ========================================

  /**
   * Handle a button click on a card or button-type message.
   * Sends the button response to the BFF and disables the message controls.
   *
   * @param button - The button item that was tapped
   * @param message - The parent message containing the button
   */
  onButtonClick(button: ButtonItem, message: BridgeChatMessage): void {
    // Prevent double-tap
    if (this.submittedMessages.has(message.id)) {
      return;
    }

    console.log(`[ChatComponent] Button clicked: ${button.id} - ${button.title}`);
    this.submittedMessages.add(message.id);
    this.chatSocket.sendButtonResponse(button);
    this.shouldScrollToBottom = true;
  }

  /**
   * Handle direct tap on a list item (WhatsApp style).
   * Sends the selection immediately and disables the list.
   *
   * @param item - The list item that was tapped
   * @param message - The parent list message
   */
  onListItemSelect(item: ListItem, message: BridgeChatMessage): void {
    if (this.submittedMessages.has(message.id)) {
      return;
    }

    console.log(`[ChatComponent] List item selected: ${item.id} - ${item.title}`);
    this.selectedListItems = { ...this.selectedListItems, [message.id]: item.id };
    this.submittedMessages.add(message.id);
    this.chatSocket.sendListResponse(item);
    this.shouldScrollToBottom = true;
  }

  /**
   * Returns true if a message's interactive controls should be disabled
   * because the user has already submitted a response.
   */
  isMessageSubmitted(messageId: string): boolean {
    return this.submittedMessages.has(messageId);
  }

  /**
   * Returns the currently selected item ID for a list message.
   */
  getSelectedListItem(messageId: string): string | null {
    return this.selectedListItems[messageId] ?? null;
  }

  /**
   * Handle chat close request
   */
  onCloseChat(): void {
    this.closeRequested.emit();
  }
}

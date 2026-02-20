import { Injectable, NgZone } from '@angular/core';
import { Subject, Observable } from 'rxjs';
import {
  ChatMessage,
  ChatConnectedData,
  ChatUser,
  ChatHistoryData,
  ChatError
} from '../models/chat.models';

/**
 * Interface that defines the Android native bridge methods
 * This interface must match the @JavascriptInterface methods in Android
 */
interface AndroidBridge {
  // Speech recognition methods
  startSpeechRecognition(): void;
  stopSpeechRecognition(): void;
  checkMicrophonePermission(): boolean;
  requestMicrophonePermission(): void;

  // Camera/gallery methods
  openCamera(): void;
  openGallery(): void;
  checkCameraPermission(): boolean;
  requestCameraPermission(): void;

  // Chat methods
  connectToChat(): void;
  disconnectFromChat(): void;
  isChatConnected(): boolean;
  joinChatRoom(roomId: string, userId: string, nickname: string): void;
  leaveChatRoom(roomId: string): void;
  getCurrentChatRoom(): string | null;
  sendChatMessage(roomId: string, content: string, type?: string): void;
  getChatHistory(roomId: string, limit?: number): void;

  // Utility methods
  showToast(message: string): void;
  log(message: string): void;
}

/**
 * Extend Window interface to include Android bridge and callbacks
 */
declare global {
  interface Window {
    Android?: AndroidBridge;

    // Speech recognition callbacks
    onSpeechResult?: (text: string) => void;
    onSpeechPartialResult?: (text: string) => void;
    onSpeechError?: (error: string) => void;
    onSpeechStart?: () => void;
    onSpeechEnd?: () => void;
    onPermissionResult?: (granted: boolean) => void;

    // Camera/image callbacks
    onImageReady?: (base64Image: string, mimeType: string) => void;
    onImageError?: (error: string) => void;
    onCameraPermissionResult?: (granted: boolean) => void;

    // Chat callbacks
    onChatConnected?: (data: ChatConnectedData) => void;
    onChatDisconnected?: () => void;
    onChatReconnecting?: (data: { attempt: number }) => void;
    onChatNewMessage?: (message: ChatMessage) => void;
    onChatBotResponse?: (message: ChatMessage) => void;
    onChatUserJoined?: (user: ChatUser) => void;
    onChatUserLeft?: (user: ChatUser) => void;
    onChatHistory?: (data: ChatHistoryData) => void;
    onChatError?: (error: ChatError) => void;
  }
}

/**
 * NativeBridgeService
 *
 * This service provides a TypeScript abstraction layer for communicating
 * with the native Android layer through the WebView JavaScript interface.
 *
 * Communication Flow:
 * 1. Angular -> Android: Call methods on window.Android object
 * 2. Android -> Angular: Android calls window.onXxx callback functions
 *
 * The service uses RxJS Subjects to convert callback-based communication
 * into Observable streams for better Angular integration.
 */
@Injectable({
  providedIn: 'root'
})
export class NativeBridgeService {

  // Subjects for speech recognition events
  private speechResultSubject = new Subject<string>();
  private speechPartialResultSubject = new Subject<string>();
  private speechErrorSubject = new Subject<string>();
  private speechStartSubject = new Subject<void>();
  private speechEndSubject = new Subject<void>();
  private permissionResultSubject = new Subject<boolean>();

  // Subjects for camera/image events
  private imageReadySubject = new Subject<{ base64: string; mimeType: string }>();
  private imageErrorSubject = new Subject<string>();
  private cameraPermissionResultSubject = new Subject<boolean>();

  // Subjects for chat events
  private chatConnectedSubject = new Subject<ChatConnectedData>();
  private chatDisconnectedSubject = new Subject<void>();
  private chatReconnectingSubject = new Subject<{ attempt: number }>();
  private chatNewMessageSubject = new Subject<ChatMessage>();
  private chatBotResponseSubject = new Subject<ChatMessage>();
  private chatUserJoinedSubject = new Subject<ChatUser>();
  private chatUserLeftSubject = new Subject<ChatUser>();
  private chatHistorySubject = new Subject<ChatHistoryData>();
  private chatErrorSubject = new Subject<ChatError>();

  // Public observables for speech
  public speechResult$: Observable<string> = this.speechResultSubject.asObservable();
  public speechPartialResult$: Observable<string> = this.speechPartialResultSubject.asObservable();
  public speechError$: Observable<string> = this.speechErrorSubject.asObservable();
  public speechStart$: Observable<void> = this.speechStartSubject.asObservable();
  public speechEnd$: Observable<void> = this.speechEndSubject.asObservable();
  public permissionResult$: Observable<boolean> = this.permissionResultSubject.asObservable();

  // Public observables for camera/images
  public imageReady$: Observable<{ base64: string; mimeType: string }> = this.imageReadySubject.asObservable();
  public imageError$: Observable<string> = this.imageErrorSubject.asObservable();
  public cameraPermissionResult$: Observable<boolean> = this.cameraPermissionResultSubject.asObservable();

  // Public observables for chat
  public chatConnected$: Observable<ChatConnectedData> = this.chatConnectedSubject.asObservable();
  public chatDisconnected$: Observable<void> = this.chatDisconnectedSubject.asObservable();
  public chatReconnecting$: Observable<{ attempt: number }> = this.chatReconnectingSubject.asObservable();
  public chatNewMessage$: Observable<ChatMessage> = this.chatNewMessageSubject.asObservable();
  public chatBotResponse$: Observable<ChatMessage> = this.chatBotResponseSubject.asObservable();
  public chatUserJoined$: Observable<ChatUser> = this.chatUserJoinedSubject.asObservable();
  public chatUserLeft$: Observable<ChatUser> = this.chatUserLeftSubject.asObservable();
  public chatHistory$: Observable<ChatHistoryData> = this.chatHistorySubject.asObservable();
  public chatError$: Observable<ChatError> = this.chatErrorSubject.asObservable();

  private isNativeEnvironment: boolean = false;

  constructor(private ngZone: NgZone) {
    this.initializeBridge();
  }

  /**
   * Initialize the bridge by setting up callback functions on the window object.
   * These callbacks will be invoked by the Android native code.
   */
  private initializeBridge(): void {
    // Check if running inside Android WebView
    this.isNativeEnvironment = typeof window.Android !== 'undefined';

    this.log(`NativeBridge initialized. Native environment: ${this.isNativeEnvironment}`);

    // Setup callback for final speech recognition result
    window.onSpeechResult = (text: string) => {
      this.ngZone.run(() => {
        this.log(`Speech result received: ${text}`);
        this.speechResultSubject.next(text);
      });
    };

    // Setup callback for partial/interim speech results
    window.onSpeechPartialResult = (text: string) => {
      this.ngZone.run(() => {
        this.speechPartialResultSubject.next(text);
      });
    };

    // Setup callback for speech recognition errors
    window.onSpeechError = (error: string) => {
      this.ngZone.run(() => {
        this.log(`Speech error: ${error}`);
        this.speechErrorSubject.next(error);
      });
    };

    // Setup callback for speech recognition start
    window.onSpeechStart = () => {
      this.ngZone.run(() => {
        this.log('Speech recognition started');
        this.speechStartSubject.next();
      });
    };

    // Setup callback for speech recognition end
    window.onSpeechEnd = () => {
      this.ngZone.run(() => {
        this.log('Speech recognition ended');
        this.speechEndSubject.next();
      });
    };

    // Setup callback for permission request result
    window.onPermissionResult = (granted: boolean) => {
      this.ngZone.run(() => {
        this.log(`Permission result: ${granted}`);
        this.permissionResultSubject.next(granted);
      });
    };

    // Setup callback for image ready (from camera or gallery)
    window.onImageReady = (base64Image: string, mimeType: string) => {
      this.ngZone.run(() => {
        this.log(`Image ready, size: ${base64Image.length} bytes`);
        this.imageReadySubject.next({ base64: base64Image, mimeType });
      });
    };

    // Setup callback for image error
    window.onImageError = (error: string) => {
      this.ngZone.run(() => {
        this.log(`Image error: ${error}`);
        this.imageErrorSubject.next(error);
      });
    };

    // Setup callback for camera permission result
    window.onCameraPermissionResult = (granted: boolean) => {
      this.ngZone.run(() => {
        this.log(`Camera permission result: ${granted}`);
        this.cameraPermissionResultSubject.next(granted);
      });
    };

    // Setup chat callbacks
    window.onChatConnected = (data: ChatConnectedData) => {
      this.ngZone.run(() => {
        this.log(`Chat connected: ${JSON.stringify(data)}`);
        this.chatConnectedSubject.next(data);
      });
    };

    window.onChatDisconnected = () => {
      this.ngZone.run(() => {
        this.log('Chat disconnected');
        this.chatDisconnectedSubject.next();
      });
    };

    window.onChatReconnecting = (data: { attempt: number }) => {
      this.ngZone.run(() => {
        this.log(`Chat reconnecting (attempt ${data.attempt})`);
        this.chatReconnectingSubject.next(data);
      });
    };

    window.onChatNewMessage = (message: ChatMessage) => {
      this.ngZone.run(() => {
        this.log(`New message received: ${message.id}`);
        this.chatNewMessageSubject.next(message);
      });
    };

    window.onChatBotResponse = (message: ChatMessage) => {
      this.ngZone.run(() => {
        this.log(`Bot response received: ${message.id}`);
        this.chatBotResponseSubject.next(message);
      });
    };

    window.onChatUserJoined = (user: ChatUser) => {
      this.ngZone.run(() => {
        this.log(`User joined: ${user.nickname} (${user.userId})`);
        this.chatUserJoinedSubject.next(user);
      });
    };

    window.onChatUserLeft = (user: ChatUser) => {
      this.ngZone.run(() => {
        this.log(`User left: ${user.nickname} (${user.userId})`);
        this.chatUserLeftSubject.next(user);
      });
    };

    window.onChatHistory = (data: ChatHistoryData) => {
      this.ngZone.run(() => {
        this.log(`Chat history received: ${data.count} messages`);
        this.chatHistorySubject.next(data);
      });
    };

    window.onChatError = (error: ChatError) => {
      this.ngZone.run(() => {
        this.log(`Chat error: ${error.code} - ${error.message}`);
        this.chatErrorSubject.next(error);
      });
    };
  }

  /**
   * Check if the app is running in a native Android WebView environment
   */
  public isNative(): boolean {
    return this.isNativeEnvironment;
  }

  /**
   * Start speech recognition through native Android SpeechRecognizer
   */
  public startSpeechRecognition(): void {
    if (this.isNativeEnvironment && window.Android) {
      this.log('Starting speech recognition...');
      window.Android.startSpeechRecognition();
    } else {
      this.log('Native bridge not available - simulating speech recognition');
      // Simulate for development/testing in browser
      this.simulateSpeechRecognition();
    }
  }

  /**
   * Stop speech recognition
   */
  public stopSpeechRecognition(): void {
    if (this.isNativeEnvironment && window.Android) {
      this.log('Stopping speech recognition...');
      window.Android.stopSpeechRecognition();
    } else {
      this.log('Native bridge not available - cannot stop speech recognition');
    }
  }

  /**
   * Check if microphone permission is granted
   */
  public checkMicrophonePermission(): boolean {
    if (this.isNativeEnvironment && window.Android) {
      return window.Android.checkMicrophonePermission();
    }
    // In browser, assume permission is granted for testing
    return true;
  }

  /**
   * Request microphone permission from the user
   */
  public requestMicrophonePermission(): void {
    if (this.isNativeEnvironment && window.Android) {
      this.log('Requesting microphone permission...');
      window.Android.requestMicrophonePermission();
    } else {
      // Simulate permission granted in browser
      setTimeout(() => {
        this.permissionResultSubject.next(true);
      }, 500);
    }
  }

  /**
   * Show a native Android toast message
   */
  public showToast(message: string): void {
    if (this.isNativeEnvironment && window.Android) {
      window.Android.showToast(message);
    } else {
      console.log(`[Toast] ${message}`);
    }
  }

  /**
   * Open native camera to take a photo
   */
  public openCamera(): void {
    if (this.isNativeEnvironment && window.Android) {
      this.log('Opening camera...');
      window.Android.openCamera();
    } else {
      this.log('Native bridge not available - cannot open camera');
      this.imageErrorSubject.next('Camara no disponible en modo web');
    }
  }

  /**
   * Open native gallery to select an image
   */
  public openGallery(): void {
    if (this.isNativeEnvironment && window.Android) {
      this.log('Opening gallery...');
      window.Android.openGallery();
    } else {
      this.log('Native bridge not available - cannot open gallery');
      this.imageErrorSubject.next('Galeria no disponible en modo web');
    }
  }

  /**
   * Check if camera permission is granted
   */
  public checkCameraPermission(): boolean {
    if (this.isNativeEnvironment && window.Android) {
      return window.Android.checkCameraPermission();
    }
    // In browser, assume permission is granted for testing
    return true;
  }

  /**
   * Request camera permission from the user
   */
  public requestCameraPermission(): void {
    if (this.isNativeEnvironment && window.Android) {
      this.log('Requesting camera permission...');
      window.Android.requestCameraPermission();
    } else {
      // Simulate permission granted in browser
      setTimeout(() => {
        this.cameraPermissionResultSubject.next(true);
      }, 500);
    }
  }

  /**
   * Log a message (sent to both console and Android logcat if available)
   */
  private log(message: string): void {
    console.log(`[NativeBridge] ${message}`);
    if (this.isNativeEnvironment && window.Android) {
      try {
        window.Android.log(message);
      } catch (e) {
        // Ignore if log method is not available
      }
    }
  }

  /**
   * Simulate speech recognition for browser testing
   */
  private simulateSpeechRecognition(): void {
    // Simulate the recognition flow
    setTimeout(() => {
      this.speechStartSubject.next();
    }, 100);

    setTimeout(() => {
      this.speechPartialResultSubject.next('Hola...');
    }, 500);

    setTimeout(() => {
      this.speechPartialResultSubject.next('Hola, este es...');
    }, 1000);

    setTimeout(() => {
      this.speechResultSubject.next('Hola, este es un mensaje de prueba desde el reconocimiento de voz');
      this.speechEndSubject.next();
    }, 2000);
  }

  // ========================================
  // CHAT BRIDGE METHODS
  // ========================================

  /**
   * Connect to chat via native bridge
   */
  public connectToChat(): void {
    if (this.isNativeEnvironment && window.Android) {
      this.log('Connecting to chat via native bridge...');
      window.Android.connectToChat();
    } else {
      this.log('Native bridge not available - simulating chat connection');
      // Simulate connection in browser for development
      setTimeout(() => {
        this.chatConnectedSubject.next({
          socketId: 'mock-socket-' + Date.now(),
          timestamp: new Date().toISOString()
        });
      }, 500);
    }
  }

  /**
   * Disconnect from chat via native bridge
   */
  public disconnectFromChat(): void {
    if (this.isNativeEnvironment && window.Android) {
      this.log('Disconnecting from chat via native bridge...');
      window.Android.disconnectFromChat();
    } else {
      this.log('Native bridge not available - simulating chat disconnection');
      this.chatDisconnectedSubject.next();
    }
  }

  /**
   * Check if chat is connected
   */
  public isChatConnected(): boolean {
    if (this.isNativeEnvironment && window.Android) {
      return window.Android.isChatConnected();
    }
    // In browser, simulate connected state
    return false;
  }

  /**
   * Join a chat room via native bridge
   */
  public joinChatRoom(roomId: string, userId: string, nickname: string): void {
    if (this.isNativeEnvironment && window.Android) {
      this.log(`Joining chat room: ${roomId} as ${nickname} (${userId})`);
      window.Android.joinChatRoom(roomId, userId, nickname);
    } else {
      this.log('Native bridge not available - simulating join room');
      // Mock for development
      setTimeout(() => {
        this.chatUserJoinedSubject.next({ userId, nickname, roomId });
      }, 300);
    }
  }

  /**
   * Leave a chat room via native bridge
   */
  public leaveChatRoom(roomId: string): void {
    if (this.isNativeEnvironment && window.Android) {
      this.log(`Leaving chat room: ${roomId}`);
      window.Android.leaveChatRoom(roomId);
    } else {
      this.log('Native bridge not available - simulating leave room');
    }
  }

  /**
   * Get current chat room
   */
  public getCurrentChatRoom(): string | null {
    if (this.isNativeEnvironment && window.Android) {
      return window.Android.getCurrentChatRoom();
    }
    return null;
  }

  /**
   * Send a chat message via native bridge
   */
  public sendChatMessage(roomId: string, content: string, type: string = 'text'): void {
    if (this.isNativeEnvironment && window.Android) {
      this.log(`Sending message to room ${roomId}: ${content.substring(0, 50)}...`);
      window.Android.sendChatMessage(roomId, content, type);
    } else {
      this.log('Native bridge not available - simulating message send');
      // Mock: simulate user message and bot response
      const mockUserMessage: ChatMessage = {
        id: 'msg-' + Date.now(),
        content,
        senderId: 'mock-user',
        senderType: 'user',
        roomId,
        timestamp: new Date().toISOString(),
        type: type as any
      };

      // Emit user message
      setTimeout(() => {
        this.chatNewMessageSubject.next(mockUserMessage);
      }, 300);

      // Simulate bot response
      this.simulateBotResponse(mockUserMessage);
    }
  }

  /**
   * Get chat history via native bridge
   */
  public getChatHistory(roomId: string, limit: number = 50): void {
    if (this.isNativeEnvironment && window.Android) {
      this.log(`Getting chat history for room ${roomId} (limit: ${limit})`);
      window.Android.getChatHistory(roomId, limit);
    } else {
      this.log('Native bridge not available - simulating chat history');
      // Mock for development
      setTimeout(() => {
        this.chatHistorySubject.next({
          roomId,
          messages: [],
          count: 0
        });
      }, 300);
    }
  }

  /**
   * Simulate bot response for development/testing
   */
  private simulateBotResponse(userMessage: ChatMessage): void {
    const botResponses = [
      'Entendido! Estoy procesando tu mensaje.',
      'Gracias por tu mensaje! Como puedo ayudarte?',
      'Interesante punto. Dejame pensarlo...',
      'He recibido tu mensaje. En que mas puedo asistirte?',
      'Perfecto! Continuemos con la conversacion.'
    ];

    setTimeout(() => {
      const botMessage: ChatMessage = {
        id: 'bot-' + Date.now(),
        content: botResponses[Math.floor(Math.random() * botResponses.length)],
        senderId: 'mock-bot',
        senderType: 'bot',
        roomId: userMessage.roomId,
        timestamp: new Date().toISOString(),
        type: 'text'
      };
      this.chatBotResponseSubject.next(botMessage);
    }, 800 + Math.random() * 700);
  }
}

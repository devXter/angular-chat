import { Component, OnInit, signal } from '@angular/core';
import { ChatComponent } from './components/chat/chat.component';
import { ChatSocketService } from './services/chat-socket.service';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [ChatComponent],
  template: `
    @if (showChat()) {
      <app-chat [sectionName]="activeSection() ?? ''" (closeRequested)="closeChat()" />
    } @else {
      <div class="home-container">
        <header class="home-header">
          <div class="header-content">
            <span class="material-icons">account_balance</span>
            <h1>Mi Banco</h1>
          </div>
          <p class="header-subtitle">Bienvenido, Usuario POC</p>
        </header>

        <div class="sections-grid">
          <button class="section-card" (click)="openChat('TEF')">
            <span class="material-icons">swap_horiz</span>
            <span class="section-name">TEF</span>
            <span class="section-desc">Transferencias</span>
          </button>

          <button class="section-card" (click)="openChat('Reclamos')">
            <span class="material-icons">report_problem</span>
            <span class="section-name">Reclamos</span>
            <span class="section-desc">Gestionar reclamos</span>
          </button>

          <button class="section-card" (click)="openChat('Tarjetas')">
            <span class="material-icons">credit_card</span>
            <span class="section-name">Tarjetas</span>
            <span class="section-desc">Consultas de tarjetas</span>
          </button>

          <button class="section-card" (click)="openChat('Cuentas')">
            <span class="material-icons">account_balance_wallet</span>
            <span class="section-name">Cuentas</span>
            <span class="section-desc">Mis cuentas</span>
          </button>
        </div>
      </div>
    }

    <!-- Debug Panel - Always visible -->
    <div class="debug-panel">
      <div class="debug-row">
        <span class="debug-label">User:</span>
        <span class="debug-value">user-poc-001</span>
      </div>
      <div class="debug-row">
        <span class="debug-label">Room:</span>
        <span class="debug-value">{{ chatSocket.currentRoomId() ?? 'ninguna' }}</span>
      </div>
      <div class="debug-row">
        <span class="debug-label">Estado:</span>
        <span class="debug-value" [class]="'status-' + chatSocket.connectionStatus()">
          {{ chatSocket.connectionStatus() }}
        </span>
      </div>
      <div class="debug-row">
        <span class="debug-label">Seccion:</span>
        <span class="debug-value">{{ activeSection() ?? 'ninguna' }}</span>
      </div>
    </div>
  `,
  styles: [`
    :host {
      display: block;
      height: 100%;
      width: 100%;
      position: relative;
    }

    .home-container {
      display: flex;
      flex-direction: column;
      height: calc(100% - 48px);
      background: #f5f5f5;
    }

    .home-header {
      background: linear-gradient(135deg, #1976d2, #1565c0);
      color: white;
      padding: 24px 16px 20px;

      .header-content {
        display: flex;
        align-items: center;
        gap: 12px;

        .material-icons {
          font-size: 32px;
        }

        h1 {
          font-size: 22px;
          font-weight: 500;
          margin: 0;
        }
      }

      .header-subtitle {
        margin: 8px 0 0 44px;
        font-size: 14px;
        opacity: 0.85;
      }
    }

    .sections-grid {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 12px;
      padding: 16px;
      flex: 1;
      align-content: start;
    }

    .section-card {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 8px;
      padding: 24px 12px;
      background: white;
      border: none;
      border-radius: 12px;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.08);
      cursor: pointer;
      transition: all 0.2s ease;

      .material-icons {
        font-size: 36px;
        color: #1976d2;
      }

      .section-name {
        font-size: 15px;
        font-weight: 500;
        color: #212121;
      }

      .section-desc {
        font-size: 12px;
        color: #757575;
      }

      &:active {
        transform: scale(0.95);
        box-shadow: 0 1px 4px rgba(0, 0, 0, 0.12);
      }
    }

    .debug-panel {
      position: fixed;
      bottom: 0;
      left: 0;
      right: 0;
      background: #263238;
      color: #b0bec5;
      display: flex;
      flex-wrap: wrap;
      gap: 4px 16px;
      padding: 6px 12px;
      font-family: 'Roboto Mono', monospace;
      font-size: 11px;
      z-index: 9999;
      min-height: 48px;
      align-items: center;
    }

    .debug-row {
      display: flex;
      gap: 4px;
      align-items: center;
    }

    .debug-label {
      color: #78909c;
    }

    .debug-value {
      color: #e0e0e0;
      font-weight: 500;
    }

    .status-connected {
      color: #4caf50;
    }

    .status-disconnected {
      color: #f44336;
    }

    .status-reconnecting {
      color: #ff9800;
    }
  `]
})
export class AppComponent implements OnInit {
  showChat = signal(false);
  activeSection = signal<string | null>(null);

  private static readonly SECTION_KEY = 'chat_active_section';

  constructor(public chatSocket: ChatSocketService) {}

  ngOnInit(): void {
    const savedSection = sessionStorage.getItem(AppComponent.SECTION_KEY);
    if (savedSection) {
      this.activeSection.set(savedSection);
      this.showChat.set(true);
    }
  }

  openChat(section: string): void {
    this.activeSection.set(section);
    this.showChat.set(true);
    sessionStorage.setItem(AppComponent.SECTION_KEY, section);
  }

  closeChat(): void {
    this.showChat.set(false);
    setTimeout(() => this.activeSection.set(null), 100);
    sessionStorage.removeItem(AppComponent.SECTION_KEY);
    this.chatSocket.clearSession();
  }
}

import { CLOSE_NOT_AUTHORISED, CLOSE_TEAM_MOVED, CLOSE_UNKNOWN_TEAM, type ClientMessage, type Role, type ServerMessage } from "../../shared/protocol";

/** "moved": a team socket whose team now plays on another phone (also a refusal: no reconnecting). */
export type SocketStatus = "connecting" | "open" | "reconnecting" | "rejected" | "moved";

/**
 * A WebSocket to one quiz room that reconnects on its own (phones lock, Wi-Fi drops).
 * The server sends full state on every connect, so nothing is lost across a reconnect.
 */
export class QuizSocket {
  status = $state<SocketStatus>("connecting");
  private ws: WebSocket | null = null;
  private attempts = 0;
  private stopped = false;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private pingTimer: ReturnType<typeof setInterval> | undefined;
  private onVisible = () => {
    if (document.visibilityState === "visible" && this.ws?.readyState !== WebSocket.OPEN) this.reconnectNow();
  };

  constructor(
    private code: string,
    private role: Role,
    private token: string | null,
    private onMessage: (msg: ServerMessage) => void,
    /** TV only: the quiz's TV key, from the link on the admin page. */
    private key: string | null = null,
  ) {
    document.addEventListener("visibilitychange", this.onVisible);
    this.connect();
  }

  send(msg: ClientMessage): boolean {
    if (this.ws?.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(msg));
    return true;
  }

  close(): void {
    this.stopped = true;
    clearTimeout(this.retryTimer);
    clearInterval(this.pingTimer);
    document.removeEventListener("visibilitychange", this.onVisible);
    this.ws?.close(1000, "bye");
  }

  private connect(): void {
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const params = new URLSearchParams({ role: this.role });
    if (this.token) params.set("token", this.token);
    if (this.key) params.set("key", this.key);
    const ws = new WebSocket(`${proto}//${location.host}/ws/${encodeURIComponent(this.code)}?${params}`);
    this.ws = ws;
    ws.onopen = () => {
      this.attempts = 0;
      this.status = "open";
      clearInterval(this.pingTimer);
      this.pingTimer = setInterval(() => this.send({ type: "ping" }), 25_000);
    };
    ws.onmessage = (e) => {
      try {
        const msg = JSON.parse(e.data as string) as ServerMessage;
        // Sent just before the close; act on it now rather than wait for the close handshake.
        if (msg.type === "error" && msg.code === "team_moved") this.status = "moved";
        this.onMessage(msg);
      } catch {
        // ignore malformed
      }
    };
    ws.onclose = (e) => {
      clearInterval(this.pingTimer);
      if (this.ws !== ws || this.stopped) return;
      if (e.code === CLOSE_TEAM_MOVED || this.status === "moved") {
        this.status = "moved";
        return;
      }
      if (e.code === CLOSE_UNKNOWN_TEAM || e.code === CLOSE_NOT_AUTHORISED) {
        this.status = "rejected";
        return;
      }
      this.status = "reconnecting";
      const delay = Math.min(1000 * 2 ** this.attempts, 8000);
      this.attempts++;
      this.retryTimer = setTimeout(() => this.connect(), delay);
    };
  }

  private reconnectNow(): void {
    if (this.stopped || this.status === "rejected" || this.status === "moved") return;
    clearTimeout(this.retryTimer);
    const old = this.ws;
    this.ws = null;
    old?.close();
    this.connect();
  }
}

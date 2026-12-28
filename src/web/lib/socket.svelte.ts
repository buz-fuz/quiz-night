import { CLOSE_NOT_AUTHORISED, HEARTBEAT, CLOSE_TEAM_MOVED, CLOSE_UNKNOWN_TEAM, type ClientMessage, type Role, type ServerMessage } from "../../shared/protocol";

/** "moved": a team socket whose team now plays on another phone (also a refusal: no reconnecting). */
export type SocketStatus = "connecting" | "open" | "reconnecting" | "rejected" | "moved";

/**
 * A WebSocket to one quiz room that reconnects on its own (phones lock, Wi-Fi drops).
 * The server sends full state on every connect, so nothing is lost across a reconnect.
 *
 * A phone that drops off the Wi-Fi often gets no close event: the socket still says it is open
 * and anything sent into it is lost. So it pings every 10 s and, if it hears nothing back for
 * 25 s, gives up on the socket and reconnects. Coming back to the page, or the network coming
 * back, sends a ping straight away and reconnects if there is no answer within 5 s.
 */
export class QuizSocket {
  status = $state<SocketStatus>("connecting");
  private ws: WebSocket | null = null;
  private attempts = 0;
  private stopped = false;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private pingTimer: ReturnType<typeof setInterval> | undefined;
  private probeTimer: ReturnType<typeof setTimeout> | undefined;
  /** When the server was last heard from on the current socket. */
  private lastHeard = 0;
  private onVisible = () => {
    if (document.visibilityState === "visible") this.check();
  };
  private onOnline = () => this.check();

  constructor(
    private code: string,
    private role: Role,
    private token: string | null,
    private onMessage: (msg: ServerMessage) => void,
    /** TV only: the quiz's TV key, from the link on the admin page. */
    private key: string | null = null,
  ) {
    document.addEventListener("visibilitychange", this.onVisible);
    window.addEventListener("online", this.onOnline);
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
    clearTimeout(this.probeTimer);
    document.removeEventListener("visibilitychange", this.onVisible);
    window.removeEventListener("online", this.onOnline);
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
      this.lastHeard = Date.now();
      clearInterval(this.pingTimer);
      this.pingTimer = setInterval(() => {
        if (Date.now() - this.lastHeard > HEARTBEAT.clientStaleMs) this.reconnectNow();
        else this.send({ type: "ping" });
      }, HEARTBEAT.pingMs);
    };
    ws.onmessage = (e) => {
      if (this.ws === ws) this.lastHeard = Date.now();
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
      if (this.ws !== ws || this.stopped) return;
      clearInterval(this.pingTimer);
      clearTimeout(this.probeTimer);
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

  /** Back on the page or back online: ping now, and reconnect unless the server answers quickly. */
  private check(): void {
    if (this.stopped || this.status === "rejected" || this.status === "moved") return;
    if (this.ws?.readyState !== WebSocket.OPEN) return this.reconnectNow();
    const asked = Date.now();
    this.send({ type: "ping" });
    clearTimeout(this.probeTimer);
    this.probeTimer = setTimeout(() => {
      if (this.lastHeard < asked) this.reconnectNow();
    }, HEARTBEAT.probeMs);
  }

  private reconnectNow(): void {
    if (this.stopped || this.status === "rejected" || this.status === "moved") return;
    clearTimeout(this.retryTimer);
    clearTimeout(this.probeTimer);
    clearInterval(this.pingTimer);
    this.status = "reconnecting";
    const old = this.ws;
    this.ws = null;
    old?.close();
    this.connect();
  }
}

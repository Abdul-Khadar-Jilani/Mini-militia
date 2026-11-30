package com.jetpackskirmish.helper;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Jetpack Skirmish game server: serves the web game, keeps the list of hosted games and relays
 * game traffic over WebSocket. Same protocol as server/lan-server.mjs. Pure Java (no Android APIs)
 * so it runs inside the Android app and on a plain JVM for testing.
 */
public final class HelperServer {
    public interface Assets { byte[] read(String path) throws IOException; }
    public interface Log { void log(String msg); }

    private final Assets assets;
    private final Log log;
    private ServerSocket server;
    private volatile boolean running;
    private int port;
    private final Map<Integer, Game> games = new ConcurrentHashMap<>();
    private final AtomicInteger nextGame = new AtomicInteger(1);
    private final AtomicInteger nextClient = new AtomicInteger(1);

    private static final class Game {
        final int id;
        final Ws host;
        volatile Map<String, Object> meta;
        final Map<Integer, Ws> clients = new ConcurrentHashMap<>();
        Game(int id, Ws host, Map<String, Object> meta) { this.id = id; this.host = host; this.meta = meta; }
    }

    public HelperServer(Assets assets, Log log) {
        this.assets = assets;
        this.log = log;
    }

    /** Starts listening on the first free port from {@code preferred}; returns the port. */
    public synchronized int start(int preferred) throws IOException {
        if (running) return port;
        IOException last = null;
        for (int p = preferred; p < preferred + 10; p++) {
            try {
                ServerSocket ss = new ServerSocket();
                ss.setReuseAddress(true);
                ss.bind(new InetSocketAddress(p));
                server = ss;
                port = p;
                break;
            } catch (IOException e) { last = e; }
        }
        if (server == null) throw last;
        running = true;
        Thread t = new Thread(this::acceptLoop, "jetpack-accept");
        t.setDaemon(true);
        t.start();
        log.log("Server running on port " + port);
        return port;
    }

    public synchronized void stop() {
        running = false;
        try { if (server != null) server.close(); } catch (IOException ignored) { }
        server = null;
        for (Game g : games.values()) {
            for (Ws c : g.clients.values()) c.close();
            g.host.close();
        }
        games.clear();
    }

    public boolean isRunning() { return running; }
    public int getPort() { return port; }
    public int gameCount() { return games.size(); }

    public static List<String> lanIps() {
        List<String> out = new ArrayList<>();
        try {
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!ni.isUp() || ni.isLoopback()) continue;
                for (InetAddress a : Collections.list(ni.getInetAddresses())) {
                    if (a instanceof Inet4Address && !a.isLoopbackAddress()) out.add(a.getHostAddress());
                }
            }
        } catch (Exception ignored) { }
        // private ranges first
        out.sort((a, b) -> Boolean.compare(!isPrivate(a), !isPrivate(b)));
        return out;
    }

    private static boolean isPrivate(String ip) {
        return ip.startsWith("192.168.") || ip.startsWith("10.") || ip.matches("^172\\.(1[6-9]|2\\d|3[01])\\..*");
    }

    // ------------------------------------------------------------------ HTTP
    private void acceptLoop() {
        while (running) {
            try {
                Socket s = server.accept();
                Thread t = new Thread(() -> handle(s), "jetpack-conn");
                t.setDaemon(true);
                t.start();
            } catch (IOException e) {
                if (running) log.log("accept failed: " + e.getMessage());
            }
        }
    }

    private static String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        int c;
        while ((c = in.read()) != -1) {
            if (c == '\n') break;
            if (c != '\r') b.write(c);
            if (b.size() > 8192) throw new IOException("line too long");
        }
        if (c == -1 && b.size() == 0) return null;
        return b.toString("UTF-8");
    }

    private void handle(Socket s) {
        try {
            s.setTcpNoDelay(true);
            InputStream in = s.getInputStream();
            OutputStream out = s.getOutputStream();
            String line = readLine(in);
            if (line == null) { s.close(); return; }
            String[] parts = line.split(" ");
            if (parts.length < 2) { s.close(); return; }
            Map<String, String> headers = new HashMap<>();
            String h;
            while ((h = readLine(in)) != null && !h.isEmpty()) {
                int c = h.indexOf(':');
                if (c > 0) headers.put(h.substring(0, c).trim().toLowerCase(Locale.ROOT), h.substring(c + 1).trim());
            }
            String target = parts[1];
            String path = target;
            Map<String, String> query = new HashMap<>();
            int q = target.indexOf('?');
            if (q >= 0) {
                path = target.substring(0, q);
                for (String kv : target.substring(q + 1).split("&")) {
                    int e = kv.indexOf('=');
                    if (e > 0) query.put(URLDecoder.decode(kv.substring(0, e), "UTF-8"), URLDecoder.decode(kv.substring(e + 1), "UTF-8"));
                }
            }
            path = URLDecoder.decode(path, "UTF-8");
            if (path.equals("/ws") && "websocket".equalsIgnoreCase(headers.get("upgrade"))) {
                upgrade(s, in, out, headers, query);
                return;
            }
            if (path.equals("/lan-info")) {
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("lan", true);
                m.put("ips", new ArrayList<Object>(lanIps()));
                m.put("port", port);
                respond(out, 200, "application/json", MiniJson.stringify(m).getBytes(StandardCharsets.UTF_8), "no-store");
            } else if (path.equals("/games")) {
                List<Object> list = new ArrayList<>();
                for (Game g : games.values()) {
                    Map<String, Object> m = new LinkedHashMap<>();
                    m.put("id", g.id);
                    m.putAll(g.meta);
                    list.add(m);
                }
                respond(out, 200, "application/json", MiniJson.stringify(list).getBytes(StandardCharsets.UTF_8), "no-store");
            } else {
                if (path.endsWith("/")) path += "index.html";
                if (path.contains("..")) { respond(out, 403, "text/plain", new byte[0], "no-store"); s.close(); return; }
                byte[] body = assets.read(path.substring(1));
                if (body == null) respond(out, 404, "text/plain", "not found".getBytes(StandardCharsets.UTF_8), "no-store");
                else respond(out, 200, mime(path), body, path.contains("/assets/") ? "max-age=31536000" : "no-cache");
            }
            s.close();
        } catch (IOException e) {
            try { s.close(); } catch (IOException ignored) { }
        }
    }

    private static String mime(String p) {
        if (p.endsWith(".html")) return "text/html; charset=utf-8";
        if (p.endsWith(".js") || p.endsWith(".mjs")) return "text/javascript";
        if (p.endsWith(".css")) return "text/css";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".webmanifest")) return "application/manifest+json";
        if (p.endsWith(".json")) return "application/json";
        return "application/octet-stream";
    }

    private static void respond(OutputStream out, int code, String type, byte[] body, String cache) throws IOException {
        String status = code == 200 ? "OK" : code == 404 ? "Not Found" : "Forbidden";
        String head = "HTTP/1.1 " + code + " " + status + "\r\nContent-Type: " + type + "\r\nContent-Length: " + body.length
                + "\r\nCache-Control: " + cache + "\r\nConnection: close\r\n\r\n";
        out.write(head.getBytes(StandardCharsets.UTF_8));
        out.write(body);
        out.flush();
    }

    // ------------------------------------------------------------------ WebSocket
    private final class Ws {
        final Socket s;
        final InputStream in;
        final OutputStream out;
        volatile boolean closed;
        Ws(Socket s, InputStream in, OutputStream out) { this.s = s; this.in = in; this.out = out; }

        synchronized void frame(int op, byte[] payload) {
            if (closed) return;
            try {
                int len = payload.length;
                ByteArrayOutputStream b = new ByteArrayOutputStream(len + 10);
                b.write(0x80 | op);
                if (len < 126) b.write(len);
                else if (len < 65536) { b.write(126); b.write(len >> 8); b.write(len & 255); }
                else { b.write(127); for (int k = 7; k >= 0; k--) b.write((int) (((long) len >> (8 * k)) & 255)); }
                b.write(payload);
                out.write(b.toByteArray());
                out.flush();
            } catch (IOException e) { close(); }
        }

        void send(String text) { frame(1, text.getBytes(StandardCharsets.UTF_8)); }

        void close() {
            if (closed) return;
            frame(8, new byte[0]);
            closed = true;
            try { s.close(); } catch (IOException ignored) { }
        }

        private void readFully(byte[] buf) throws IOException {
            int off = 0;
            while (off < buf.length) {
                int r = in.read(buf, off, buf.length - off);
                if (r < 0) throw new IOException("eof");
                off += r;
            }
        }

        /** Blocks reading messages until the socket closes. */
        void loop(java.util.function.Consumer<String> onMessage) {
            ByteArrayOutputStream frag = new ByteArrayOutputStream();
            try {
                byte[] h2 = new byte[2];
                while (!closed) {
                    readFully(h2);
                    int b0 = h2[0] & 255, b1 = h2[1] & 255;
                    long len = b1 & 127;
                    if (len == 126) { byte[] e = new byte[2]; readFully(e); len = ((e[0] & 255) << 8) | (e[1] & 255); }
                    else if (len == 127) { byte[] e = new byte[8]; readFully(e); len = 0; for (byte x : e) len = (len << 8) | (x & 255); }
                    if (len > 4_000_000) throw new IOException("frame too large");
                    byte[] mask = new byte[4];
                    boolean masked = (b1 & 128) != 0;
                    if (masked) readFully(mask);
                    byte[] payload = new byte[(int) len];
                    readFully(payload);
                    if (masked) for (int k = 0; k < payload.length; k++) payload[k] ^= mask[k & 3];
                    int op = b0 & 15;
                    boolean fin = (b0 & 128) != 0;
                    if (op == 8) break;
                    if (op == 9) { frame(10, payload); continue; }
                    if (op == 10) continue;
                    frag.write(payload);
                    if (fin) {
                        String msg = frag.toString("UTF-8");
                        frag.reset();
                        onMessage.accept(msg);
                    }
                }
            } catch (IOException ignored) {
            } finally {
                close();
            }
        }
    }

    private void upgrade(Socket s, InputStream in, OutputStream out, Map<String, String> headers, Map<String, String> query) throws IOException {
        String key = headers.get("sec-websocket-key");
        if (key == null) { s.close(); return; }
        String accept;
        try {
            MessageDigest sha1 = MessageDigest.getInstance("SHA-1");
            accept = Base64.getEncoder().encodeToString(sha1.digest((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").getBytes(StandardCharsets.UTF_8)));
        } catch (Exception e) { s.close(); return; }
        out.write(("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + accept + "\r\n\r\n").getBytes(StandardCharsets.UTF_8));
        out.flush();
        s.setSoTimeout(0);
        Ws ws = new Ws(s, in, out);
        if ("host".equals(query.get("role"))) runHost(ws, query.get("name"));
        else runClient(ws, query.get("game"));
    }

    private static Map<String, Object> cleanMeta(Object raw) {
        Map<?, ?> m = raw instanceof Map ? (Map<?, ?>) raw : Collections.emptyMap();
        Map<String, Object> o = new LinkedHashMap<>();
        o.put("name", str(m.get("name"), 32, "Game"));
        o.put("host", str(m.get("host"), 16, ""));
        Object md = m.get("mode");
        o.put("mode", "tdm".equals(md) || "koth".equals(md) ? md : "ffa");
        o.put("map", str(m.get("map"), 24, ""));
        o.put("players", clamp(m.get("players"), 0, 99, 1));
        o.put("max", clamp(m.get("max"), 1, 99, 6));
        o.put("locked", Boolean.TRUE.equals(m.get("locked")));
        o.put("playing", Boolean.TRUE.equals(m.get("playing")));
        return o;
    }

    private static String str(Object v, int max, String def) {
        String s = v == null ? "" : v.toString();
        if (s.length() > max) s = s.substring(0, max);
        return s.isEmpty() ? def : s;
    }

    private static int clamp(Object v, int lo, int hi, int def) {
        if (!(v instanceof Number)) return def;
        return Math.max(lo, Math.min(hi, ((Number) v).intValue()));
    }

    private void runHost(Ws ws, String name) {
        Map<String, Object> init = new HashMap<>();
        init.put("name", name == null ? "Game" : name);
        Game g = new Game(nextGame.getAndIncrement(), ws, cleanMeta(init));
        games.put(g.id, g);
        ws.send("{\"game\":" + g.id + "}");
        log.log("Game #" + g.id + " opened");
        ws.loop(msg -> {
            Object parsed;
            try { parsed = MiniJson.parse(msg); } catch (RuntimeException e) { return; }
            if (!(parsed instanceof Map)) return;
            Map<?, ?> m = (Map<?, ?>) parsed;
            if (m.containsKey("meta")) { g.meta = cleanMeta(m.get("meta")); return; }
            Object to = m.get("to");
            if (!(to instanceof Number)) return;
            Ws c = g.clients.get(((Number) to).intValue());
            if (c == null) return;
            if (Boolean.TRUE.equals(m.get("kick"))) c.close();
            else if (m.get("d") instanceof String) c.send((String) m.get("d"));
        });
        games.remove(g.id);
        log.log("Game #" + g.id + " \"" + g.meta.get("name") + "\" closed");
        for (Ws c : g.clients.values()) {
            c.send("{\"t\":\"err\",\"msg\":\"The host closed the game.\"}");
            c.close();
        }
        g.clients.clear();
    }

    private void runClient(Ws ws, String gameId) {
        Game g = null;
        try { g = games.get(Integer.parseInt(gameId)); } catch (Exception ignored) { }
        if (g == null) {
            ws.send("{\"t\":\"err\",\"msg\":\"That game is no longer available.\"}");
            ws.close();
            return;
        }
        final Game game = g;
        int id = nextClient.getAndIncrement();
        game.clients.put(id, ws);
        game.host.send("{\"join\":" + id + "}");
        ws.loop(msg -> { if (!game.host.closed) game.host.send("{\"from\":" + id + ",\"d\":" + MiniJson.quote(msg) + "}"); });
        game.clients.remove(id);
        if (!game.host.closed) game.host.send("{\"leave\":" + id + "}");
    }

    /** Desktop/test entry point: java HelperServer <webDir> [port] */
    public static void main(String[] args) throws Exception {
        File root = new File(args.length > 0 ? args[0] : "dist").getCanonicalFile();
        int p = args.length > 1 ? Integer.parseInt(args[1]) : 3000;
        HelperServer srv = new HelperServer(path -> {
            File f = new File(root, path).getCanonicalFile();
            if (!f.getPath().startsWith(root.getPath()) || !f.isFile()) return null;
            return Files.readAllBytes(f.toPath());
        }, System.out::println);
        int port = srv.start(p);
        for (String ip : lanIps()) System.out.println("  http://" + ip + ":" + port);
        Thread.currentThread().join();
    }
}

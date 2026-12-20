package com.shadow.lgremote;

import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.security.cert.X509Certificate;
import java.util.ArrayList;
import java.util.List;

import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;

/**
 * Minimal RFC 6455 WebSocket client for talking to an LG TV on the local network.
 *
 * Why this exists: LG TVs expose a TLS port (3001) with a self-signed certificate and an old
 * TLS stack, and newer webOS firmware refuses to pair over the plain port. An Android WebView
 * cannot be told to trust that certificate, so the app opens its sockets here instead.
 * It also sends no Origin header, which the TV may dislike from a browser.
 *
 * Certificate checks are intentionally disabled: the peer is a device on your own LAN that
 * can only present a self-signed certificate. Do not reuse this class for internet traffic.
 */
class TvWebSocket {

    interface Listener {
        void onOpen();
        void onMessage(String text);
        void onClose(int code);
        void onError(String message);
    }

    private final String url;
    private final Listener listener;
    private volatile Socket socket;
    private OutputStream out;
    private final Object writeLock = new Object();
    private volatile boolean closedEmitted = false;
    private volatile boolean closing = false;
    private final SecureRandom random = new SecureRandom();

    TvWebSocket(String url, Listener listener) {
        this.url = url;
        this.listener = listener;
    }

    void start() {
        Thread t = new Thread(this::run, "TvWebSocket");
        t.setDaemon(true);
        t.start();
    }

    // ------------------------------------------------------------------ connection
    private void run() {
        boolean opened = false;
        try {
            URI uri = URI.create(url);
            boolean secure = "wss".equalsIgnoreCase(uri.getScheme());
            int port = uri.getPort() != -1 ? uri.getPort() : (secure ? 443 : 80);
            String host = uri.getHost();
            String path = uri.getRawPath() == null || uri.getRawPath().isEmpty() ? "/" : uri.getRawPath();
            if (uri.getRawQuery() != null) path += "?" + uri.getRawQuery();

            Socket raw = new Socket();
            raw.connect(new InetSocketAddress(host, port), 5000);
            raw.setTcpNoDelay(true);

            Socket s = raw;
            if (secure) {
                SSLSocket ssl = (SSLSocket) trustAllFactory().createSocket(raw, host, port, true);
                ssl.setSoTimeout(8000);
                permissive(ssl);
                ssl.startHandshake();
                s = ssl;
            }
            s.setSoTimeout(8000); // bounds the upgrade handshake only
            socket = s;
            out = s.getOutputStream();
            InputStream in = s.getInputStream();

            // --- HTTP upgrade
            byte[] keyBytes = new byte[16];
            random.nextBytes(keyBytes);
            String key = base64(keyBytes);
            String req = "GET " + path + " HTTP/1.1\r\n"
                    + "Host: " + host + ":" + port + "\r\n"
                    + "Upgrade: websocket\r\n"
                    + "Connection: Upgrade\r\n"
                    + "Sec-WebSocket-Key: " + key + "\r\n"
                    + "Sec-WebSocket-Version: 13\r\n\r\n";
            synchronized (writeLock) {
                out.write(req.getBytes(StandardCharsets.US_ASCII));
                out.flush();
            }
            String head = readHeaders(in);
            String statusLine = head.split("\r\n", 2)[0];
            if (!statusLine.contains(" 101")) {
                throw new IOException("Upgrade refused: " + statusLine);
            }

            s.setSoTimeout(0); // control sockets are long-lived
            opened = true;
            listener.onOpen();
            readLoop(new DataInputStream(in));
        } catch (Exception e) {
            if (!closing) listener.onError(String.valueOf(e.getClass().getSimpleName() + ": " + e.getMessage()));
            emitClose(1006);
        } finally {
            if (!opened) emitClose(1006);
            closeQuietly();
        }
    }

    /** java.util.Base64 needs Android 8; the app supports Android 7, so encode by hand. */
    private static String base64(byte[] in) {
        final String abc = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < in.length; i += 3) {
            int b0 = in[i] & 0xFF;
            int b1 = i + 1 < in.length ? in[i + 1] & 0xFF : 0;
            int b2 = i + 2 < in.length ? in[i + 2] & 0xFF : 0;
            sb.append(abc.charAt(b0 >> 2));
            sb.append(abc.charAt(((b0 & 3) << 4) | (b1 >> 4)));
            sb.append(i + 1 < in.length ? abc.charAt(((b1 & 15) << 2) | (b2 >> 6)) : '=');
            sb.append(i + 2 < in.length ? abc.charAt(b2 & 63) : '=');
        }
        return sb.toString();
    }

    private static String readHeaders(InputStream in) throws IOException {
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        int state = 0; // matches \r\n\r\n
        while (state < 4) {
            int b = in.read();
            if (b < 0) throw new IOException("Connection closed during handshake");
            buf.write(b);
            if ((b == '\r' && (state == 0 || state == 2)) || (b == '\n' && (state == 1 || state == 3))) state++;
            else state = (b == '\r') ? 1 : 0;
            if (buf.size() > 16384) throw new IOException("Handshake response too large");
        }
        return buf.toString("ISO-8859-1");
    }

    // ------------------------------------------------------------------ framing
    private void readLoop(DataInputStream in) throws IOException {
        ByteArrayOutputStream message = new ByteArrayOutputStream();
        boolean inText = false;
        while (true) {
            int b0 = in.read();
            if (b0 < 0) { emitClose(1006); return; }
            int b1 = in.readUnsignedByte();
            boolean fin = (b0 & 0x80) != 0;
            int opcode = b0 & 0x0F;
            boolean masked = (b1 & 0x80) != 0;
            long len = b1 & 0x7F;
            if (len == 126) len = in.readUnsignedShort();
            else if (len == 127) len = in.readLong();
            if (len > 16L * 1024 * 1024) throw new IOException("Frame too large");
            byte[] mask = null;
            if (masked) { mask = new byte[4]; in.readFully(mask); }
            byte[] payload = new byte[(int) len];
            in.readFully(payload);
            if (mask != null) for (int i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];

            switch (opcode) {
                case 0x1: // text
                    message.reset();
                    message.write(payload);
                    inText = true;
                    if (fin) { deliver(message); inText = false; }
                    break;
                case 0x0: // continuation
                    if (inText) {
                        message.write(payload);
                        if (fin) { deliver(message); inText = false; }
                    }
                    break;
                case 0x8: { // close
                    int code = payload.length >= 2 ? ((payload[0] & 0xFF) << 8) | (payload[1] & 0xFF) : 1005;
                    sendFrame(0x8, payload.length >= 2 ? new byte[] {payload[0], payload[1]} : new byte[0]);
                    emitClose(code);
                    return;
                }
                case 0x9: // ping -> pong
                    sendFrame(0xA, payload);
                    break;
                default: // pong / binary: ignore
                    break;
            }
        }
    }

    private void deliver(ByteArrayOutputStream message) {
        listener.onMessage(new String(message.toByteArray(), StandardCharsets.UTF_8));
    }

    private void sendFrame(int opcode, byte[] payload) throws IOException {
        byte[] mask = new byte[4];
        random.nextBytes(mask);
        ByteArrayOutputStream f = new ByteArrayOutputStream(payload.length + 14);
        f.write(0x80 | opcode);
        if (payload.length < 126) {
            f.write(0x80 | payload.length);
        } else if (payload.length <= 0xFFFF) {
            f.write(0x80 | 126);
            f.write(payload.length >> 8);
            f.write(payload.length & 0xFF);
        } else {
            f.write(0x80 | 127);
            long l = payload.length;
            for (int i = 7; i >= 0; i--) f.write((int) ((l >> (8 * i)) & 0xFF));
        }
        f.write(mask);
        for (int i = 0; i < payload.length; i++) f.write(payload[i] ^ mask[i & 3]);
        synchronized (writeLock) {
            if (out == null) throw new IOException("Not connected");
            out.write(f.toByteArray());
            out.flush();
        }
    }

    // ------------------------------------------------------------------ public API
    void send(String text) throws IOException {
        sendFrame(0x1, text.getBytes(StandardCharsets.UTF_8));
    }

    void close() {
        closing = true;
        try {
            sendFrame(0x8, new byte[] {0x03, (byte) 0xE8}); // 1000
        } catch (Exception ignored) {
        }
        closeQuietly();
        emitClose(1000);
    }

    private synchronized void emitClose(int code) {
        if (closedEmitted) return;
        closedEmitted = true;
        listener.onClose(code);
    }

    private void closeQuietly() {
        try {
            Socket s = socket;
            if (s != null) s.close();
        } catch (IOException ignored) {
        }
    }

    // ------------------------------------------------------------------ TLS (LAN device, self-signed)
    private static SSLSocketFactory trustAllFactory() throws Exception {
        TrustManager[] trustAll = new TrustManager[] {
            new X509TrustManager() {
                public void checkClientTrusted(X509Certificate[] c, String a) {}
                public void checkServerTrusted(X509Certificate[] c, String a) {}
                public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
            }
        };
        SSLContext ctx = SSLContext.getInstance("TLS");
        ctx.init(null, trustAll, new SecureRandom());
        return ctx.getSocketFactory();
    }

    /** Old TVs need legacy protocol versions / cipher suites that modern defaults switch off. */
    private static void permissive(SSLSocket ssl) {
        List<String> protocols = new ArrayList<>();
        for (String p : ssl.getSupportedProtocols()) {
            if (p.equals("TLSv1") || p.equals("TLSv1.1") || p.equals("TLSv1.2") || p.equals("TLSv1.3")) protocols.add(p);
        }
        if (!protocols.isEmpty()) ssl.setEnabledProtocols(protocols.toArray(new String[0]));

        List<String> suites = new ArrayList<>();
        for (String c : ssl.getSupportedCipherSuites()) {
            String u = c.toUpperCase();
            if (u.contains("NULL") || u.contains("ANON") || u.contains("EXPORT") || u.contains("_DES_") || u.contains("RC4")) continue;
            if (u.contains("EMPTY_RENEGOTIATION") || u.contains("FALLBACK_SCSV")) continue;
            suites.add(c);
        }
        if (!suites.isEmpty()) ssl.setEnabledCipherSuites(suites.toArray(new String[0]));
    }
}

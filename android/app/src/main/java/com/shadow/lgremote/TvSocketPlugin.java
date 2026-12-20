package com.shadow.lgremote;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.concurrent.ConcurrentHashMap;

/**
 * Exposes native WebSockets to the web layer. JS calls connect/send/disconnect with a numeric
 * socket id and receives {id, type, data?, code?, message?} on the "ws" event, where type is one of
 * open | message | close | error.
 */
@CapacitorPlugin(name = "TvSocket")
public class TvSocketPlugin extends Plugin {

    private final ConcurrentHashMap<Integer, TvWebSocket> sockets = new ConcurrentHashMap<>();

    private void emit(int id, String type, String data, Integer code, String message) {
        JSObject o = new JSObject();
        o.put("id", id);
        o.put("type", type);
        if (data != null) o.put("data", data);
        if (code != null) o.put("code", code.intValue());
        if (message != null) o.put("message", message);
        notifyListeners("ws", o);
    }

    @PluginMethod
    public void connect(PluginCall call) {
        final Integer id = call.getInt("id");
        final String url = call.getString("url");
        if (id == null || url == null) {
            call.reject("id and url are required");
            return;
        }
        TvWebSocket ws = new TvWebSocket(url, new TvWebSocket.Listener() {
            @Override public void onOpen() { emit(id, "open", null, null, null); }
            @Override public void onMessage(String text) { emit(id, "message", text, null, null); }
            @Override public void onClose(int code) { sockets.remove(id); emit(id, "close", null, code, null); }
            @Override public void onError(String message) { emit(id, "error", null, null, message); }
        });
        sockets.put(id, ws);
        ws.start();
        call.resolve();
    }

    @PluginMethod
    public void send(PluginCall call) {
        Integer id = call.getInt("id");
        String text = call.getString("text");
        TvWebSocket ws = id == null ? null : sockets.get(id);
        if (ws == null || text == null) {
            call.reject("socket not open");
            return;
        }
        try {
            ws.send(text);
            call.resolve();
        } catch (Exception e) {
            call.reject("send failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void disconnect(PluginCall call) {
        Integer id = call.getInt("id");
        TvWebSocket ws = id == null ? null : sockets.remove(id);
        if (ws != null) ws.close();
        call.resolve();
    }
}

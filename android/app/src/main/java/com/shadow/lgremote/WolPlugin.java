package com.shadow.lgremote;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.util.ArrayList;
import java.util.List;

/**
 * Wake-on-LAN. A WebView cannot send UDP, so the "Power on" button calls this.
 * Magic packet = 6 x 0xFF followed by the target MAC repeated 16 times.
 * We send it to the global broadcast and to the TV's /24 broadcast on ports 9 and 7,
 * plus a unicast copy, because routers and TVs differ in what they let through.
 */
@CapacitorPlugin(name = "Wol")
public class WolPlugin extends Plugin {

    @PluginMethod
    public void send(final PluginCall call) {
        final String mac = call.getString("mac");
        final String ip = call.getString("ip");
        if (mac == null) {
            call.reject("mac is required");
            return;
        }

        new Thread(() -> {
            try {
                byte[] macBytes = parseMac(mac);
                byte[] packet = new byte[6 + 16 * 6];
                for (int i = 0; i < 6; i++) packet[i] = (byte) 0xFF;
                for (int i = 0; i < 16; i++) System.arraycopy(macBytes, 0, packet, 6 + i * 6, 6);

                List<String> targets = new ArrayList<>();
                targets.add("255.255.255.255");
                if (ip != null && ip.matches("\\d+\\.\\d+\\.\\d+\\.\\d+")) {
                    targets.add(ip.substring(0, ip.lastIndexOf('.')) + ".255");
                    targets.add(ip);
                }

                try (DatagramSocket socket = new DatagramSocket()) {
                    socket.setBroadcast(true);
                    for (String target : targets) {
                        InetAddress addr = InetAddress.getByName(target);
                        for (int port : new int[] {9, 7}) {
                            socket.send(new DatagramPacket(packet, packet.length, addr, port));
                        }
                    }
                }
                call.resolve(new JSObject().put("sent", true));
            } catch (Exception e) {
                call.reject("Wake-on-LAN failed: " + e.getMessage());
            }
        }).start();
    }

    private static byte[] parseMac(String mac) {
        String[] parts = mac.trim().split("[:\\-]");
        if (parts.length != 6) throw new IllegalArgumentException("Invalid MAC address");
        byte[] out = new byte[6];
        for (int i = 0; i < 6; i++) out[i] = (byte) Integer.parseInt(parts[i], 16);
        return out;
    }
}

#!/usr/bin/env python3
"""
Lecteur minimal du pavé numérique via Linux evdev.
Les événements sont transmis à Node.js en JSON sur stdout.
"""
import json
import select
import sys
import time
from power_chords import PowerChords

try:
    from evdev import InputDevice, list_devices, ecodes
except ImportError:
    print("Le module Python evdev est absent. Installer python3-evdev.", file=sys.stderr)
    sys.exit(2)

requested_name = sys.argv[1].strip().lower() if len(sys.argv) > 1 else ""

START_KEYS = {"KEY_KP1", "KEY_END"}       # 1 avec NumLock, End sans NumLock
STOP_KEYS = {"KEY_KP0", "KEY_INSERT"}     # 0 avec NumLock, Insert sans NumLock
ALLOWED_KEYS = START_KEYS | STOP_KEYS

def emit(kind, **values):
    print(json.dumps({"type": kind, **values}), flush=True)

def find_keyboards():
    matches = []
    for device_path in list_devices():
        try:
            device = InputDevice(device_path)
            if requested_name and requested_name not in device.name.lower():
                device.close()
                continue

            capabilities = device.capabilities()
            keys = set(capabilities.get(ecodes.EV_KEY, []))
            if keys.intersection({
                ecodes.KEY_KP1, ecodes.KEY_END,
                ecodes.KEY_KP0, ecodes.KEY_INSERT
            }):
                matches.append(device)
            else:
                device.close()
        except (OSError, PermissionError):
            continue
    return matches

def main():
    devices = []
    chords = {}
    last_scan = 0
    last_ready = None

    emit("status", message="Recherche du pavé numérique (evdev)...")

    while True:
        now = time.monotonic()

        # Recherche initiale et nouvelle recherche périodique pour gérer
        # le branchement/débranchement du clavier.
        if not devices or now - last_scan >= 3:
            last_scan = now
            known_paths = {device.path for device in devices}
            for device in find_keyboards():
                if device.path not in known_paths:
                    devices.append(device)
                    chords[device.path] = PowerChords()
                    known_paths.add(device.path)
                    emit("status", message=f"Pavé numérique détecté : {device.name} ({device.path})")
                else:
                    device.close()

        ready = bool(devices)
        if ready != last_ready:
            emit("keyboard", ready=ready)
            last_ready = ready

        if not devices:
            time.sleep(1)
            continue

        try:
            readable, _, _ = select.select(devices, [], [], 1)
        except (OSError, ValueError):
            # Un périphérique peut avoir été débranché pendant select().
            for stale_device in devices:
                try:
                    stale_device.close()
                except OSError:
                    pass
            devices.clear()
            chords.clear()
            readable = []

        for device in readable:
            try:
                for event in device.read():
                    if event.type != ecodes.EV_KEY:
                        continue
                    key_name = ecodes.KEY.get(event.code, "")
                    action = chords[device.path].feed(key_name, event.value)
                    if action:
                        emit("power", action=action)
                    # value=1 : appui ; value=0 : relâchement ; value=2 : répétition.
                    if event.value != 1:
                        continue

                    if key_name in ALLOWED_KEYS:
                        emit("key", code=key_name)
            except (OSError, PermissionError):
                emit("status", message=f"Pavé numérique déconnecté : {device.path}")
                try:
                    devices.remove(device)
                except ValueError:
                    pass
                chords.pop(device.path, None)
                try:
                    device.close()
                except OSError:
                    pass

if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass

"""Detect power chords on one keypad. Release + before another action."""


class PowerChords:
    def __init__(self):
        self.plus_held = False
        self.used = False

    def feed(self, key, value):
        # evdev values are 1 for press, 0 for release, and 2 for repeat.
        if key == 'KEY_KPPLUS':
            if value == 1:
                self.plus_held = True
            elif value == 0:
                self.plus_held = False
                self.used = False
            return None

        if value == 1 and self.plus_held and not self.used:
            action = {'KEY_KP8': 'reboot', 'KEY_KP9': 'poweroff'}.get(key)
            if action:
                self.used = True
                return action
        return None

import unittest

from src.helpers.power_chords import PowerChords


class PowerChordsTest(unittest.TestCase):
    def test_reboot_and_poweroff(self):
        chords = PowerChords()
        self.assertIsNone(chords.feed('KEY_KPPLUS', 1))
        self.assertEqual(chords.feed('KEY_KP8', 1), 'reboot')
        chords.feed('KEY_KPPLUS', 0)
        chords.feed('KEY_KPPLUS', 1)
        self.assertEqual(chords.feed('KEY_KP9', 1), 'poweroff')

    def test_requires_plus_held_and_ignores_repeats(self):
        chords = PowerChords()
        self.assertIsNone(chords.feed('KEY_KP8', 1))
        chords.feed('KEY_KPPLUS', 1)
        self.assertIsNone(chords.feed('KEY_KP8', 2))
        self.assertEqual(chords.feed('KEY_KP8', 1), 'reboot')
        self.assertIsNone(chords.feed('KEY_KP9', 1))
        chords.feed('KEY_KPPLUS', 0)
        self.assertIsNone(chords.feed('KEY_KP9', 1))


if __name__ == '__main__':
    unittest.main()

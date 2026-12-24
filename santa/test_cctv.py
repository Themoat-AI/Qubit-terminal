"""Checks on the camera scanner. Run: python -m pytest test_cctv.py"""
import cv2
import numpy as np

import cctv


def street(n=6):
    r = np.random.default_rng(0)
    base = r.integers(20, 60, (288, 352, 3), np.uint8)
    return [base.copy() for _ in range(n)]


def test_red_figure_gets_a_close_up():
    F = street()
    for f in F:
        f[180:230, 250:275] = (200, 20, 30)
    pics, where = cctv.views(F)
    assert pics.shape[1:] == (224, 224, 3) and where[0] == (3, 0, 0, 0)
    _, x, y, s = where[1]
    assert x <= 250 and x + s >= 275 and y <= 180 and y + s >= 230


def test_moving_figure_gets_a_close_up_in_the_frame_it_appears():
    F = street()
    F[4][100:150, 60:85] = 180
    k, x, y, s = cctv.views(F)[1][1]
    assert k == 4 and x <= 60 and x + s >= 85 and y <= 100 and y + s >= 150


def test_still_scene_has_no_close_ups():
    F = [np.full((288, 352, 3), 40, np.uint8)] * 6
    assert len(cctv.views(F)[1]) == 1


def test_sighting_needs_history_a_high_score_and_a_jump():
    assert cctv.sighting(9.0, [0.0]) == (None, -2.0)
    assert cctv.sighting(5.0, [-2.0, -1.0, -2.0]) == (-2.0, 2.0)
    assert cctv.sighting(5.0, [4.0, 4.5, 4.2])[1] < 0      # a shop window that always looks festive
    assert cctv.sighting(1.0, [-6.0, -6.0])[1] < 0


def test_reads_stills_and_survives_rubbish():
    ok, jpg = cv2.imencode(".jpg", street(1)[0])
    assert cctv.read_clip(jpg.tobytes())[0].shape == (288, 352, 3)
    assert cctv.read_clip(None) == [] and cctv.read_clip(b"not a picture at all") == []

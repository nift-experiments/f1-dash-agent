#!/usr/bin/env python3
"""Generate synthetic recorded fixture data for offline f1-dash testing.

Fictional teams/drivers only. Encodes CarData.z and Position.z in the same raw
deflate base64 representation used by the upstream live protocol.
"""
import base64, json, math, zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TEAMS = [("Aurora","7C4DFF"),("Boreal","00D2BE"),("Cirrus","FF8700"),("Delta","229971"),("Ember","E8002D"),
         ("Fjord","0067FF"),("Gale","B6BABD"),("Helix","00E701"),("Ion","FFC0CB"),("Joule","F596C8")]
DRIVERS = []
for i in range(20):
    team, colour = TEAMS[i // 2]
    n = i + 1
    DRIVERS.append({"RacingNumber": str(n), "BroadcastName": f"F DRIVER {n:02d}", "FullName": f"Fictional Driver {n:02d}",
                    "Tla": f"D{n:02d}", "Line": i + 1, "TeamName": team, "TeamColour": colour, "FirstName": "Fictional",
                    "LastName": f"Driver {n:02d}", "Reference": f"DRIVER{n:02d}", "HeadshotUrl": "", "CountryCode": "GBR"})

def raw_deflate_b64(obj):
    co = zlib.compressobj(9, zlib.DEFLATED, -15)
    data = co.compress(json.dumps(obj, separators=(",", ":")).encode()) + co.flush()
    return base64.b64encode(data).decode()

def make_state(lap=12, order=None, temp="24.1"):
    order = order or list(range(1, 21))
    dl = {d["RacingNumber"]: d for d in DRIVERS}
    lines, stats, app = {}, {}, {}
    for pos, num in enumerate(order, start=1):
        n = str(num)
        base = 90000 + pos * 420
        sectors = []
        for si in range(3):
            segs = []
            for sj in range(6):
                st = 0
                if si == 0 and sj <= 2: st = 2051 if pos == 1 else 2049
                elif si == 1 and sj == 2: st = 2046 if pos % 4 == 0 else (2049 if pos <= 2 else 2048)
                elif si == 2 and sj == 4: st = 2049 if pos % 3 == 0 else 2048
                elif sj > 3: st = 2048
                segs.append({"Status": st})
            sectors.append({"Stopped": False, "Value": f"{base/1000 + si*2.7:.3f}", "PreviousValue": "", "Status": 1,
                            "OverallFastest": pos == 1, "PersonalFastest": pos <= 3, "Segments": segs})
        last = f"{base//60000}:{(base%60000)/1000:06.3f}"
        lines[n] = {
            "RacingNumber": n, "Position": str(pos), "InPit": num == 19, "PitOut": False, "KnockedOut": False,
            "Retired": num == 20, "Stopped": False, "Status": 1, "ShowPosition": True, "Line": pos,
            "NumberOfLaps": lap, "NumberOfPitStops": 1 if num % 5 == 0 else 0,
            "LastLapTime": {"Value": last if pos < 20 else "", "OverallFastest": pos == 1, "PersonalFastest": pos <= 3},
            "BestLapTime": {"Value": f"{base//60000}:{((base+500)%60000)/1000:06.3f}", "OverallFastest": pos == 1, "PersonalFastest": pos <= 3},
            "GapToLeader": "LEADER" if pos == 1 else f"+{pos*1.4-0.9:.3f}",
            "IntervalToPositionAhead": {"Value": "0.000" if pos == 1 else f"+{0.3+pos*0.12:.3f}", "Catching": pos % 3 == 0},
            "TimeDiffToFastest": "" if pos == 1 else f"+{pos*1.4-0.9:.3f}",
            "TimeDiffToPositionAhead": "" if pos == 1 else f"+{0.3+pos*0.12:.3f}",
            "Stats": [{"TimeDiffToFastest": f"+{pos*1.4-0.9:.3f}", "TimeDifftoPositionAhead": f"+{0.3+pos*0.12:.3f}"}] * 3,
            "Sectors": sectors,
            "Speeds": {"I1": {"Value": str(285+(20-pos)), "Status": 1, "OverallFastest": pos == 1, "PersonalFastest": pos <= 4},
                       "I2": {"Value": str(268+(20-pos)), "Status": 1, "OverallFastest": pos == 1, "PersonalFastest": pos <= 4},
                       "Fl": {"Value": str(315+(20-pos)), "Status": 1, "OverallFastest": pos == 1, "PersonalFastest": pos <= 4},
                       "St": {"Value": str(330+(20-pos)), "Status": 1, "OverallFastest": pos == 1, "PersonalFastest": pos <= 4},
                       "FL": {"Value": str(315+(20-pos)), "Status": 1, "OverallFastest": pos == 1, "PersonalFastest": pos <= 4},
                       "ST": {"Value": str(330+(20-pos)), "Status": 1, "OverallFastest": pos == 1, "PersonalFastest": pos <= 4}},
        }
        stats[n] = {"Line": pos, "RacingNumber": n, "PersonalBestLapTime": {"Value": last, "Position": 1 if pos == 1 else pos},
                    "BestSectors": [{"Value": f"{base/1000+si*2.7:.3f}", "Position": 1 if pos == 1 else pos} for si in range(3)],
                    "BestSpeeds": {k: {"Value": str(340 - pos // 2), "Position": 1 if pos == 1 else pos} for k in ("I1","I2","Fl","St","FL","ST")}}
        app[n] = {"RacingNumber": n, "Line": pos, "GridPos": str(max(1, pos + (-1 if pos % 2 else 1))),
                  "Stints": [{"TotalLaps": max(1, lap - 8), "Compound": "MEDIUM", "New": "false"},
                             {"TotalLaps": 8, "Compound": "SOFT", "New": "true"}]}
    cars = {str(n): {"Channels": {"0": 9800 + n * 90, "2": 265 + n, "3": 7, "4": 100 if n % 4 else 55,
                                  "5": 0 if n % 4 else 120, "45": 10 if n % 5 == 0 else 8, "46": 0}} for n in range(1, 21)}
    positions = {str(n): {"Status": "OnTrack" if n not in (19, 20) else "OffTrack",
                          "X": 5000 + int(3200 * math.cos(n / 20.0 * math.tau)),
                          "Y": 5000 + int(2200 * math.sin(n / 20.0 * math.tau)), "Z": 0} for n in range(1, 21)}
    cd = {"Entries": [{"Utc": "2026-12-30T14:05:00.000Z", "Cars": cars}]}
    pos = {"Position": [{"Timestamp": "2026-12-30T14:05:00.000Z", "Entries": positions}]}
    state = {
        "Heartbeat": {"Utc": "2026-12-30T14:05:00.000Z"},
        "ExtrapolatedClock": {"Utc": "2026-12-30T14:05:00.000Z", "Remaining": "00:42:15", "Extrapolating": True},
        "TopThree": {"Withheld": False, "Lines": []},
        "TrackStatus": {"Status": "1", "Message": "All Clear"},
        "SessionStatus": {"Status": "Started"},
        "LapCount": {"CurrentLap": lap, "TotalLaps": 58},
        "WeatherData": {"AirTemp": temp, "Humidity": "47.2", "Pressure": "1012.4", "Rainfall": "0", "TrackTemp": "38.6", "WindDirection": "135", "WindSpeed": "12.4"},
        "DriverList": dl,
        "SessionInfo": {"Meeting": {"Key": 1, "Name": "Fictional Grand Prix", "OfficialName": "Fictional Grand Prix 2026",
            "Location": "Harbour", "Country": {"Key": 1, "Code": "GBR", "Name": "United Kingdom"},
            "Circuit": {"Key": 9, "ShortName": "Harbour Circuit"}},
            "ArchiveStatus": {"Status": "Complete"}, "Key": 1, "Type": "Race", "Name": "Race",
            "StartDate": "2026-12-30T13:00:00.000Z", "EndDate": "2026-12-30T15:00:00.000Z", "GmtOffset": "00:00:00",
            "Path": "2026/2026_01_Test/"},
        "SessionData": {"Series": [], "StatusSeries": [{"Utc": "2026-12-30T13:00:00.000Z", "TrackStatus": "1"}]},
        "RaceControlMessages": {"Messages": [
            {"Utc": "2026-12-30T13:01:00.000Z", "Lap": 1, "Message": "SESSION STARTED", "Category": "Other"},
            {"Utc": "2026-12-30T13:03:00.000Z", "Lap": 5, "Message": "DRS ENABLED", "Category": "Drs"},
            {"Utc": "2026-12-30T13:04:00.000Z", "Lap": 9, "Message": "TRACK LIMITS AT TURN 4 CAR 12", "Category": "Other"},
        ]},
        "TimingData": {"Lines": lines, "Withheld": False},
        "TimingStats": {"Withheld": False, "Lines": stats, "SessionType": "Race", "_kf": True},
        "TimingAppData": {"Lines": app},
        "TeamRadio": {"Captures": [
            {"Utc": "2026-12-30T14:02:10.000Z", "RacingNumber": "1", "Path": "TeamRadio/DRIVER01/20261230_140210.mp3"},
            {"Utc": "2026-12-30T14:03:40.000Z", "RacingNumber": "2", "Path": "TeamRadio/DRIVER02/20261230_140340.mp3"},
        ]},
        "ChampionshipPrediction": {
            "Drivers": {str(n): {"RacingNumber": str(n), "CurrentPosition": n, "PredictedPosition": max(1, n + (1 if n % 3 == 0 else 0)),
                                 "CurrentPoints": 440 - n * 17, "PredictedPoints": 442 - n * 17} for n in range(1, 21)},
            "Teams": {name: {"TeamName": name, "CurrentPosition": idx + 1, "PredictedPosition": idx + 1,
                             "CurrentPoints": 700 - idx * 60, "PredictedPoints": 705 - idx * 60} for idx, (name, _) in enumerate(TEAMS)},
        },
        "CarDataZ": raw_deflate_b64(cd),
        "PositionZ": raw_deflate_b64(pos),
    }
    return state, cd, pos

def main():
    initial, cd, pos = make_state()
    order2 = list(range(1, 21)); order2[2], order2[3] = order2[3], order2[2]
    state2, cd2, pos2 = make_state(lap=13, order=order2, temp="24.7")
    updates = [
        {"LapCount": {"CurrentLap": 13, "TotalLaps": 58},
         "TimingData": state2["TimingData"], "TimingAppData": state2["TimingAppData"], "TimingStats": state2["TimingStats"],
         "WeatherData": state2["WeatherData"], "CarDataZ": raw_deflate_b64(cd2), "PositionZ": raw_deflate_b64(pos2)},
        {"RaceControlMessages": {"Messages": state2["RaceControlMessages"]["Messages"] + [
            {"Utc": "2026-12-30T14:05:20.000Z", "Lap": 13, "Message": "YELLOW IN SECTOR 2", "Category": "Flag", "Flag": "YELLOW", "Scope": "Sector", "Sector": 2}]},
         "TrackStatus": {"Status": "2", "Message": "Yellow Flag"}, "LapCount": {"CurrentLap": 14, "TotalLaps": 58},
         "TimingData": state2["TimingData"]},
    ]
    fixture = {"description": "Synthetic recorded F1 Dash fixture (fictional teams/drivers) for offline testing",
               "initial": initial, "updates": updates}
    (ROOT / "fixtures" / "session.json").write_text(json.dumps(fixture, separators=(",", ":")))
    schedule = []
    for i, (name, country, start) in enumerate([
        ("Fictional Grand Prix", "United Kingdom", "2026-12-27T13:00:00.000Z"),
        ("Harbour Grand Prix", "Fictionalia", "2027-01-10T13:00:00.000Z"),
        ("Coastal Grand Prix", "Fictionalia", "2027-01-24T13:00:00.000Z")]):
        schedule.append({"name": name, "countryName": country, "countryKey": None,
                         "start": start, "end": start.replace("13:00", "15:00"),
                         "over": i == 0,
                         "sessions": [
                             {"kind": "Practice 1", "start": start, "end": start.replace("13:00", "14:00")},
                             {"kind": "Qualifying", "start": start.replace("13:00", "15:00"), "end": start.replace("13:00", "16:00")},
                             {"kind": "Race", "start": start.replace("13:00", "14:00"), "end": start.replace("13:00", "16:00")},
                         ]})
    (ROOT / "fixtures" / "schedule.json").write_text(json.dumps(schedule, indent=1))
    (ROOT / "fixtures" / "drivers.json").write_text(json.dumps(DRIVERS, indent=1))
    print("wrote fixtures")

if __name__ == "__main__":
    main()

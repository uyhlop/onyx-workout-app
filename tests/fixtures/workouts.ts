/** Synthetic workouts only — never real health records. */
export const USER_A = "11111111-1111-4111-8111-111111111111";
export const USER_B = "22222222-2222-4222-8222-222222222222";

export const run5k = {
  external_id: "HK-SYNTH-0001",
  workout_type: "running",
  source_name: "Synthetic Watch",
  started_at: "2026-12-07T07:00:00-05:00",
  ended_at: "2026-12-07T07:31:00-05:00",
  timezone: "America/New_York",
  active_duration_s: 1800,
  distance_mi: 3.11,
  avg_hr: 152,
  max_hr: 171,
  energy_kcal: 342,
  elevation_gain_ft: 48,
  cadence: 168,
  cadence_unit: "spm",
  hr_zones: [
    { zone: 2, min_bpm: 120, max_bpm: 140, seconds: 300 },
    { zone: 3, min_bpm: 140, max_bpm: 160, seconds: 1200 },
  ],
};

/** Missing metrics must stay null. */
export const stairsNoHr = {
  external_id: "HK-SYNTH-0002",
  workout_type: "stairmaster",
  started_at: "2026-12-08T23:30:00Z",
  ended_at: "2026-12-09T00:10:00Z",
  active_duration_s: 2400,
};

export const treadmill = {
  external_id: "HK-SYNTH-0003",
  workout_type: "treadmill_running",
  started_at: "2026-12-09T12:00:00Z",
  ended_at: "2026-12-09T12:40:00Z",
  active_duration_s: 2400,
  distance_mi: 4,
  avg_pace_s_per_mi: 590,
};

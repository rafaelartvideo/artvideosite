import test from "node:test";
import assert from "node:assert/strict";
import { distanceKm, summarizeFieldTrip, currentSpeedKmh, summarizeStationaryPeriods, summarizeGpsCoverage } from "./field-trip.mjs";

const start = Date.parse("2026-11-25T10:00:00Z");
const point = (seconds, longitude, extra = {}) => ({
  latitude: 0, longitude, accuracy_m: 5,
  recorded_at: new Date(start + seconds * 1000).toISOString(), ...extra,
});

test("distance and observed track match known coordinates", () => {
  assert.ok(Math.abs(distanceKm(point(0, 0), point(60, 0.01)) - 1.11195) < 0.001);
  const trip = summarizeFieldTrip([point(0, 0), point(60, 0.01), point(120, 0.02)]);
  assert.ok(Math.abs(trip.distanceKm - 2.2239) < 0.001);
  assert.equal(trip.segments.length, 1);
});

test("does not invent travel over gaps or unrealistic GPS jumps", () => {
  const trip = summarizeFieldTrip([point(0, 0), point(60, 0.01), point(500, 0.02),
    point(501, 2), point(561, 2.01)]);
  assert.equal(trip.gaps, 2);
  assert.equal(trip.segments.length, 2);
  assert.ok(Math.abs(trip.distanceKm - 2.2239) < 0.001);
});

test("filters stationary jitter and does not mistake continuous stationary data for signal loss", () => {
  const points = Array.from({ length: 30 }, (_, i) => point(i * 30, i % 2 ? 0.00003 : 0));
  const trip = summarizeFieldTrip(points);
  assert.equal(trip.distanceKm, 0);
  assert.equal(trip.gaps, 0);
  assert.equal(trip.segments.length, 0);
});

test("breaks the path at poor accuracy and rejects duplicate timestamps", () => {
  const trip = summarizeFieldTrip([point(0, 0), point(60, 0.01),
    point(60, 0.02), point(90, 0.03, { accuracy_m: 150 }), point(120, 0.04)]);
  assert.equal(trip.rejected, 2);
  assert.equal(trip.segments.length, 1);
  assert.ok(Math.abs(trip.distanceKm - 1.11195) < 0.001);
});

test("speed needs a fresh actual GPS fix and active sharing", () => {
  const unit = { is_active: true, is_sharing: true, speed_mps: 10,
    last_seen_at: new Date(start).toISOString(), last_recorded_at: new Date(start).toISOString() };
  assert.equal(currentSpeedKmh(unit, start + 10000), 36);
  assert.equal(currentSpeedKmh(unit, start + 61000), null);
  assert.equal(currentSpeedKmh({ ...unit, last_recorded_at: null }, start), null);
  assert.equal(currentSpeedKmh({ ...unit, is_sharing: false }, start), null);
  assert.equal(currentSpeedKmh({ ...unit, speed_mps: 0 }, start), 0);
});

test("stationary periods require continuous nearby GPS samples and preserve separate stops",()=>{
 const data=[point(0,0),point(60,.00002),point(120,0),point(180,.01),point(240,.01001),point(300,.01),point(600,.01)];
 const s=summarizeStationaryPeriods(data);
 assert.equal(s.stops.length,2);assert.equal(s.totalSeconds,240);assert.equal(s.stops[0].durationSeconds,120);
 assert.equal(summarizeStationaryPeriods([point(0,0),point(600,0)]).totalSeconds,0);
 assert.equal(summarizeStationaryPeriods([point(0,0),point(60,0,{accuracy_m:150}),point(120,0),point(180,0)]).totalSeconds,0);
 assert.equal(summarizeStationaryPeriods([point(0,0),point(60,.001),point(120,.002)]).totalSeconds,0);
});

test("stationary time is recognized after one minute but never grows across a signal outage",()=>{
 const samples=[0,9,16,23,46,54,69,74].map((seconds,i)=>point(seconds,i%2?.00003:0));
 const observed=summarizeStationaryPeriods(samples);
 assert.equal(observed.totalSeconds,74);
 assert.equal(observed.stops.length,1);
 assert.equal(summarizeStationaryPeriods([...samples,point(500,0)]).totalSeconds,74);
 assert.equal(summarizeStationaryPeriods([point(0,0),point(30,0),point(59,0)]).totalSeconds,0);
 assert.equal(summarizeStationaryPeriods([point(0,0),point(30,0),point(60,0)]).totalSeconds,60);
});

test("GPS outages remain separate from observed stops and moving fixes do not count as stops",()=>{
 const p=[point(0,0,{speed_mps:0}),point(30,0,{speed_mps:0}),point(60,0,{speed_mps:0}),point(90,0,{speed_mps:4}),point(600,0,{speed_mps:0}),point(630,0),point(660,0)];
 assert.equal(summarizeStationaryPeriods(p).totalSeconds,120);
 assert.equal(summarizeGpsCoverage(p).missingSeconds,510);
 assert.equal(summarizeGpsCoverage(p).gaps,1);
 assert.equal(summarizeGpsCoverage(p).lastFix,start+660000);
});

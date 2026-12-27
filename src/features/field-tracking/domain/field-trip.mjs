// Distância observada pelo GPS; não representa odômetro nem distância roteada.
const RADIUS_KM = 6371.0088;
const radians = value => value * Math.PI / 180;
export function distanceKm(a, b) {
  const dLat = radians(b.latitude - a.latitude);
  const dLon = radians(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(radians(a.latitude)) *
    Math.cos(radians(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * RADIUS_KM * Math.asin(Math.sqrt(Math.min(1, Math.max(0, h))));
}
function valid(point) {
  return Number.isFinite(point.latitude) && Math.abs(point.latitude) <= 90 &&
    Number.isFinite(point.longitude) && Math.abs(point.longitude) <= 180 &&
    Number.isFinite(Date.parse(point.recorded_at)) &&
    (point.accuracy_m == null || (Number.isFinite(Number(point.accuracy_m)) &&
      Number(point.accuracy_m) >= 0 && Number(point.accuracy_m) <= 100));
}
// Pontos em ordem cronológica. Lacunas e saltos não são conectados.
export function summarizeFieldTrip(points) {
  let distance = 0, rejected = 0, gaps = 0, accepted = 0;
  let previous = null;
  let lastObservation = null;
  let segment = [];
  const segments = [];
  const finish = () => { if (segment.length > 1) segments.push(segment); segment = []; };
  for (const point of points) {
    if (!valid(point)) { rejected++; finish(); previous = null; lastObservation = null; continue; }
    const position = [point.latitude, point.longitude];
    if (!previous) { segment = [position]; previous = point; lastObservation = point; accepted++; continue; }
    const elapsed = (Date.parse(point.recorded_at) - Date.parse(previous.recorded_at)) / 1000;
    const observationGap = (Date.parse(point.recorded_at) - Date.parse(lastObservation.recorded_at)) / 1000;
    if (observationGap <= 0 || elapsed <= 0) { rejected++; continue; }
    const observationKm = distanceKm(lastObservation, point);
    lastObservation = point;
    const km = distanceKm(previous, point);
    if (observationGap > 300 || observationKm / observationGap * 3600 > 160 || km / elapsed * 3600 > 160) {
      gaps++; finish(); segment = [position]; previous = point; accepted++; continue;
    }
    // Evita somar pequenas oscilações do GPS quando não há movimento observado.
    if (km >= 0.015) {
      distance += km;
      segment.push(position);
      previous = point;
      accepted++;
    }
  }
  finish();
  return { distanceKm: distance, rejected, gaps, accepted, segments };
}
export function currentSpeedKmh(unit, now = Date.now()) {
  if (!unit.is_active || !unit.is_sharing || unit.speed_mps == null) return null;
  const seen = Date.parse(unit.last_seen_at ?? "");
  const recorded = Date.parse(unit.last_recorded_at ?? "");
  const speed = Number(unit.speed_mps);
  if (!Number.isFinite(seen) || !Number.isFinite(recorded) ||
      now - seen > 60000 || now - recorded > 60000 ||
      seen - now > 30000 || recorded - now > 30000 ||
      !Number.isFinite(speed) || speed < 0 || speed > 160 / 3.6) return null;
  return Math.round(speed * 3.6);
}

// Observed stationary periods: require repeated GPS fixes, never infer time
// from missing samples, and keep a fixed anchor to avoid counting slow drift.
export function summarizeStationaryPeriods(points,{radiusM=50,minSeconds=60,maxGapSeconds=120}={}){
 const stops=[];let anchor=null,last=null,samples=0;
 const finish=()=>{if(anchor&&last&&samples>=3){const durationSeconds=(Date.parse(last.recorded_at)-Date.parse(anchor.recorded_at))/1000;if(durationSeconds>=minSeconds)stops.push({latitude:anchor.latitude,longitude:anchor.longitude,startedAt:anchor.recorded_at,endedAt:last.recorded_at,durationSeconds});}anchor=null;last=null;samples=0;};
 for(const p of points){
  if(!valid(p)||(p.speed_mps!=null&&Number.isFinite(Number(p.speed_mps))&&Number(p.speed_mps)>1.5)){finish();continue;}
  if(last){const gap=(Date.parse(p.recorded_at)-Date.parse(last.recorded_at))/1000;if(gap<=0)continue;if(gap>maxGapSeconds||distanceKm(anchor,p)*1000>radiusM){finish();}}
  if(!anchor){anchor=p;samples=0;}last=p;samples++;
 }
 finish();return {stops,totalSeconds:stops.reduce((n,s)=>n+s.durationSeconds,0)};
}

/** Time between reliable fixes that exceeds the permitted heartbeat gap.
 * Report as missing observation, never as stationary or moving time. */
export function summarizeGpsCoverage(points,maxGapSeconds=120){
 let previous=null,missingSeconds=0,gaps=0;
 for(const p of points){
  if(!valid(p))continue;
  const time=Date.parse(p.recorded_at);
  if(previous!==null&&time<=previous)continue;
  if(previous!==null&&(time-previous)/1000>maxGapSeconds){missingSeconds+=(time-previous)/1000;gaps++;}
  previous=time;
 }
 return {missingSeconds,gaps,lastFix:previous??0};
}

// Tempo em movimento observado: só entre registros próximos; lacunas nunca são contadas.
export function summarizeMovingSeconds(points,{minSpeedMps=1,maxGapSeconds=120}={}){
 let previous=null,seconds=0;
 for(const p of points){
  if(!valid(p))continue;
  if(previous){
   const elapsed=(Date.parse(p.recorded_at)-Date.parse(previous.recorded_at))/1000;
   if(elapsed<=0)continue;
   if(elapsed<=maxGapSeconds&&distanceKm(previous,p)*1000/elapsed>=minSpeedMps)seconds+=elapsed;
  }
  previous=p;
 }
 return seconds;
}

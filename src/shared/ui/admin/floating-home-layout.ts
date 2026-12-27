export type FloatingHomeId = "pbx" | "attendance";
export type FloatingHomePanel = { id:FloatingHomeId;width:number;height:number;expanded:boolean;clearance:number };
export type FloatingHomePlacement = {right:number;bottom:number;maxHeight:number};
const MARGIN=20, GAP=12, MIN_HEADER=64;

/** Deterministic homes: PBX at the right, attendance to its left or above.
 * Manual positions are not registered. Caps are based on the viewport and
 * collapsed header heights, never on an expanded panel's already capped height.
 */
export function layoutFloatingHomes(panels:FloatingHomePanel[],vw:number,vh:number):Partial<Record<FloatingHomeId,FloatingHomePlacement>>{
 const phone=panels.find(p=>p.id==="pbx"), attendance=panels.find(p=>p.id==="attendance");
 if(!phone||!attendance)return {};
 const margin=Math.min(MARGIN,Math.max(0,(vw-Math.max(phone.width,attendance.width))/2));
 const bottom=Math.max(MARGIN,phone.clearance,attendance.clearance);
 const available=Math.max(0,vh-bottom-MARGIN);
 if(phone.width+attendance.width+GAP+2*margin<=vw){
  return {pbx:{right:margin,bottom,maxHeight:available},attendance:{right:margin+phone.width+GAP,bottom,maxHeight:available}};
 }
 // Narrow screens: stack the panels; reserve a complete collapsed header
 // before giving the remaining height to the expanded panel(s).
 const budget=Math.max(0,available-GAP);
 const phoneMin=phone.expanded?MIN_HEADER:Math.ceil(phone.height);
 const attendanceMin=attendance.expanded?MIN_HEADER:Math.ceil(attendance.height);
 const reservePhone=Math.min(phoneMin,Math.floor(budget/2)+(attendanceMin<budget/2?Math.floor(budget/2)-attendanceMin:0));
 const reserveAttendance=Math.min(attendanceMin,Math.max(0,budget-reservePhone));
 const extra=Math.max(0,budget-reservePhone-reserveAttendance);
 let phoneCap=reservePhone, attendanceCap=reserveAttendance;
 if(phone.expanded&&attendance.expanded){phoneCap+=Math.floor(extra/2);attendanceCap+=Math.ceil(extra/2);}
 else if(phone.expanded)phoneCap+=extra;
 else if(attendance.expanded)attendanceCap+=extra;
 else {phoneCap+=Math.min(extra,Math.max(0,phoneMin-phoneCap));attendanceCap+=Math.max(0,extra-Math.max(0,phoneMin-reservePhone));}
 const phoneHeight=Math.min(Math.ceil(phone.height),phoneCap);
 return {pbx:{right:margin,bottom,maxHeight:phoneCap},attendance:{right:margin,bottom:bottom+phoneHeight+GAP,maxHeight:attendanceCap}};
}

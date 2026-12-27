export function calendarMonthDate(month, offset=0) {
  return new Date(Date.UTC(Number(month.slice(0,4)), Number(month.slice(5))-1+offset, 1));
}
export function calendarMonthDays(month) {
  const first=calendarMonthDate(month);
  const year=first.getUTCFullYear(), index=first.getUTCMonth();
  const length=new Date(Date.UTC(year,index+1,0)).getUTCDate(), offset=first.getUTCDay();
  return Array.from({length:Math.ceil((offset+length)/7)*7},(_,i)=>new Date(Date.UTC(year,index,i-offset+1)).toISOString().slice(0,10));
}
export function groupCalendarItems(items) {
  const result=new Map();
  for (const item of items) {
    const list=result.get(item.planned_on)||[];
    list.push(item);result.set(item.planned_on,list);
  }
  return result;
}

// Only open external navigation after an explicit user click.
function destination(value) {
  if(typeof value==="string"&&value.trim())return value.trim();
  if(value&&Number.isFinite(value.latitude)&&Math.abs(value.latitude)<=90&&Number.isFinite(value.longitude)&&Math.abs(value.longitude)<=180)return value.latitude+","+value.longitude;
  throw Error("Destino inválido.");
}
export function googleNavigationUrl(target) {
  return "https://www.google.com/maps/dir/?"+new URLSearchParams({api:"1",destination:destination(target),travelmode:"driving",dir_action:"navigate"});
}
export function wazeNavigationUrl(target) {
  const value=destination(target);
  return "https://www.waze.com/ul?"+new URLSearchParams({[typeof target==="string"?"q":"ll"]:value,navigate:"yes"});
}
// At most three intermediate stops for mobile browsers. Every leg is preserved.
export function googleRouteLinks(origin,stops,returnToOrigin=false,finalDestination) {
  const start=destination(origin);
  const points=[...stops.map(destination),...(finalDestination?[destination(finalDestination)]:returnToOrigin?[start]:[])];
  const links=[];
  let from=start;
  for(let i=0;i<points.length;i+=4) {
    const group=points.slice(i,i+4),end=group.at(-1);
    const params=new URLSearchParams({api:"1",origin:from,destination:end,travelmode:"driving"});
    if(group.length>1)params.set("waypoints",group.slice(0,-1).join("|"));
    const url="https://www.google.com/maps/dir/?"+params;
    if(url.length>2048)throw Error("Link muito longo. Navegue por parada.");
    links.push(url);from=end;
  }
  return links;
}

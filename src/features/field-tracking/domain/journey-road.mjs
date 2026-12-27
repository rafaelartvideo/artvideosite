/** Split by the router's actual waypoint indexes, never nearest geometry point (outbound and return can overlap). */
export function splitJourneyRoad(route,hasReturn){
 const geometry=route?.geometry??[];
 if(!geometry.length)return {outbound:[],returnPath:[],unsplit:false};
 const line=geometry.map(p=>[p[1],p[0]]);
 if(!hasReturn)return {outbound:line,returnPath:[],unsplit:false};
 const indexes=route?.way_points;
 if(!Array.isArray(indexes)||indexes.length<3||indexes[0]!==0||indexes.at(-1)!==line.length-1||!indexes.every((n,i)=>Number.isInteger(n)&&n>=0&&n<line.length&&(i===0||n>=indexes[i-1])))return {outbound:[],returnPath:[],unsplit:true};
 const split=indexes.at(-2);
 return {outbound:line.slice(0,split+1),returnPath:line.slice(split),unsplit:false};
}

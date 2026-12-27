import {TileLayer} from "react-leaflet";
import {useLogisticsMapConfig} from "./useHeiGITRouting";
export function LogisticsTileLayer({org}:{org:string}){
 const config=useLogisticsMapConfig(org);
 const key=config.data?.provider==="tomtom"?config.data.mapKey:undefined;
 if(config.isPending)return null;
 if(!key)return <TileLayer attribution="&copy; OpenStreetMap contributors" url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"/>;
 return <TileLayer key="tomtom" attribution='&copy; <a href="https://www.tomtom.com/" target="_blank" rel="noopener noreferrer">TomTom</a>' url={"https://api.tomtom.com/map/1/tile/basic/main/{z}/{x}/{y}.png?key="+encodeURIComponent(key)} maxNativeZoom={22} maxZoom={22}/>;
}

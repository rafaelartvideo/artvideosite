import test from "node:test";
import assert from "node:assert/strict";
import {googleNavigationUrl,wazeNavigationUrl,googleRouteLinks} from "./navigation-links.mjs";
import {readFileSync} from "node:fs";
test("links use official hosts and encode addresses",()=>{
  const address="Rua São José, 12, Aracaju - SE";
  const google=new URL(googleNavigationUrl(address)),waze=new URL(wazeNavigationUrl(address));
  assert.equal(google.hostname,"www.google.com");assert.equal(google.searchParams.get("api"),"1");assert.equal(google.searchParams.get("destination"),address);assert.equal(google.searchParams.get("dir_action"),"navigate");
  assert.equal(waze.hostname,"www.waze.com");assert.equal(waze.searchParams.get("q"),address);
  assert.equal(waze.searchParams.get("navigate"),"yes");
  assert.equal(new URL(wazeNavigationUrl({latitude:-10.9,longitude:-37.1})).searchParams.get("ll"),"-10.9,-37.1");
  assert.throws(()=>googleNavigationUrl({latitude:91,longitude:0}));
});
test("multi-stop mobile links preserve sequence, continuity and return",()=>{
  const stops=Array.from({length:10},(_,i)=>"Parada "+i);
  const links=googleRouteLinks("Empresa",stops,true).map(s=>new URL(s));
  assert.equal(links.length,3);
  const recovered=[];let from="Empresa";
  for(const link of links){
    assert.equal(link.searchParams.get("origin"),from);
    const waypoints=link.searchParams.get("waypoints")?.split("|")??[];
    assert.ok(waypoints.length<=3);
    from=link.searchParams.get("destination");
    recovered.push(...waypoints,from);
  }
  assert.deepEqual(recovered,[...stops,"Empresa"]);
});
test("pilot UI does not call the paid Google Routes function",()=>{
  const ui=readFileSync(new URL("../presentation/RoutesWorkspace.tsx",import.meta.url),"utf8");
  const repo=readFileSync(new URL("../infrastructure/logistics-routes.repository.ts",import.meta.url),"utf8");
  assert.doesNotMatch(ui,/calculateGoogleRoute|Calcular pelas ruas/);
  assert.doesNotMatch(repo,/functions\.invoke/);
});

import {parseAddress, searchVariants, classifyCandidate, geoapifyQuery, classifyGeoapifyCandidate, classifyGeoapifyFallback} from "../../../../supabase/functions/logistics-heigit/geocoding.mjs";
test("geocoding preserves the house and expands UF even when retrying without CEP",()=>{
 const address="Rua 28, 232, Parque dos Faróis, Nossa Senhora do Socorro, SE, 49160-442";
 assert.equal(parseAddress(address).house,"232");
 const variants=searchVariants(address);
 assert.equal(variants.length,3);
 assert.equal(variants[1].address,"Rua 28 232");
 assert.equal(variants[1].locality,"Nossa Senhora do Socorro");
 assert.match(variants[2].text,/Rua 28 232/);
 assert.doesNotMatch(variants[2].text,/49160/);
});
test("exact requires house, street and city, but not absent postal metadata",()=>{
 const address="Rua Laranjeiras, 1190, Getúlio Vargas, Aracaju, SE, 49055-380";
 const candidate={label:"Rua Laranjeiras 1190, Aracaju, Sergipe",street:"Rua Laranjeiras",housenumber:"1190",locality:"Aracaju",region:"Sergipe",layer:"address",confidence:.95};
 assert.equal(classifyCandidate(address,candidate).exact,false);
 assert.equal(classifyCandidate(address,{...candidate,postalcode:"49055-380"}).exact,true);
 assert.equal(classifyCandidate(address,{...candidate,housenumber:"100"}).exact,false);
 assert.equal(classifyCandidate(address,{...candidate,locality:"Outra cidade",label:"Rua Laranjeiras, Outra cidade, Sergipe"}).approximate,false);
 assert.equal(classifyCandidate(address,{...candidate,postalcode:"12345000"}).exact,false);
 assert.equal(classifyCandidate(address,{...candidate,layer:"street"}).approximate,true);
 assert.equal(classifyCandidate(address,{...candidate,layer:"postalcode"}).approximate,false);
});
test("CEP-only origin can be shown but not used for routing",()=>{
 const ui=readFileSync(new URL("../presentation/RoutesWorkspace.tsx",import.meta.url),"utf8");
 const fleet=readFileSync(new URL("../presentation/FleetWorkspace.tsx",import.meta.url),"utf8");
 assert.match(ui,/const routeOrigin=resolvedOrigin;/);
 assert.match(fleet,/const routingOrigin=roadOrigin;/);
});

test("Geoapify structured search preserves house number and postal code",()=>{
 const query=geoapifyQuery("Rua Alfa, 23, Bairro Centro, Cidade Exemplo, SE, 49000-001");
 assert.equal(query.housenumber,"23");assert.equal(query.street,"Rua Alfa");assert.equal(query.city,"Cidade Exemplo");assert.equal(query.state,"Sergipe");assert.equal(query.postcode,"49000-001");assert.equal(query.text,undefined);assert.equal(query.filter,"countrycode:br");
});
test("Geoapify building quality distinguishes confirmed matches, postal discrepancies and wrong addresses",()=>{
 const address="Rua Alfa, 23, Bairro Centro, Cidade Exemplo, SE, 49000-001";
 const building={formatted:"Rua Alfa 23, Bairro Centro, Cidade Exemplo - SE, 49000-001",street:"Rua Alfa",housenumber:"23",city:"Cidade Exemplo",state:"Sergipe",state_code:"SE",postcode:"49000-001",country_code:"br",result_type:"building",rank:{confidence:1,confidence_building_level:1,match_type:"full_match"}};
 assert.equal(classifyGeoapifyCandidate(address,building).exact,true);
 const discrepancy=classifyGeoapifyCandidate(address,{...building,postcode:"49000-002"});
 assert.equal(discrepancy.exact,false);assert.equal(discrepancy.approximate,true);assert.equal(discrepancy.buildingMatch,true);assert.equal(discrepancy.postalMismatch,true);assert.equal(discrepancy.matchedPostalCode,"49000-002");
 assert.equal(classifyGeoapifyCandidate(address,{...building,housenumber:"24"}),null);
 assert.equal(classifyGeoapifyCandidate(address,{...building,street:"Rua Beta"}),null);
 assert.equal(classifyGeoapifyCandidate(address,{...building,city:"Outro Município"}),null);
 assert.equal(classifyGeoapifyCandidate(address,{...building,country_code:"us"}),null);
 assert.equal(classifyGeoapifyCandidate(address,{...building,postcode:"49000-002",formatted:"Rua Alfa 23, Outro Bairro, Cidade Exemplo"}),null);
 assert.equal(classifyGeoapifyCandidate(address,{...building,result_type:"street",housenumber:undefined}).exact,false);
});

test("independent destination is the last navigation leg rather than origin",()=>{
 const links=googleRouteLinks("Casa",["Cliente A","Cliente B"],false,{latitude:-10.9,longitude:-37.1}).map(x=>new URL(x));
 assert.equal(links[0].searchParams.get("origin"),"Casa");assert.equal(links.at(-1).searchParams.get("destination"),"-10.9,-37.1");assert.equal(links[0].searchParams.get("waypoints"),"Cliente A|Cliente B");
 assert.equal(new URL(googleRouteLinks("Casa",["Cliente"],false)[0]).searchParams.get("destination"),"Cliente");
});


test("street and postal fallbacks are previews, not verified building coordinates",()=>{
 const address="Rodovia Alfa, 87, Bairro Exemplo, Cidade Exemplo, SE, 49142-230";
 const street=geoapifyQuery(address,"street"),postal=geoapifyQuery(address,"postal");
 assert.equal(street.housenumber,undefined);assert.equal(street.postcode,undefined);assert.equal(street.city,"Cidade Exemplo");
 assert.equal(postal.postcode,"49142-230");assert.equal(postal.street,undefined);
 const candidate={street:"Rod. Alfa",city:"Cidade Exemplo",state_code:"SE",postcode:"49142-230",country_code:"br",result_type:"street",rank:{confidence:.8}};
 assert.equal(classifyGeoapifyFallback(address,candidate,"street").exact,false);
 assert.equal(classifyGeoapifyFallback(address,candidate,"street").precision,"street");
 assert.equal(classifyGeoapifyFallback(address,{...candidate,city:"Outra cidade"},"street"),null);
 assert.equal(classifyGeoapifyFallback(address,{...candidate,postcode:"49000-000"},"postal"),null);
 assert.equal(classifyGeoapifyFallback(address,candidate,"postal").exact,false);
 const ui=readFileSync(new URL("../presentation/RoutesWorkspace.tsx",import.meta.url),"utf8");
 const repo=readFileSync(new URL("../infrastructure/logistics-routes.repository.ts",import.meta.url),"utf8");
 const driver=readFileSync(new URL("../presentation/DriverPortal.tsx",import.meta.url),"utf8");
 assert.match(ui,/located.retry\(j.address\)/);
 assert.match(ui,/useAutomaticJourneyPoints\(unresolvedAddresses/);
 assert.match(ui,/manuallyConfirmed.current.add\(s.id\)/);
 assert.match(ui,/saveJourneyCustomerPin\(org,address,s\)/);
 assert.match(repo,/matches.length===1/);
 assert.match(repo,/if\(address.shared_map_url\)return false/);
 assert.match(driver,/waitingPlan\?\.planned_departure\?\?shift.planned_start_at/);
 assert.match(driver,/table:"logistics_route_plans",filter:"shift_id=eq."/);
 assert.match(driver,/refetchInterval:30000/);
});


test("active journey map keeps GPS visible and routes newly resolved stops without pretending approximate pins are confirmed",()=>{
 const map=readFileSync(new URL("../presentation/JourneyMap.tsx",import.meta.url),"utf8");
 const support=readFileSync(new URL("../presentation/JourneyMapSupport.tsx",import.meta.url),"utf8");
 assert.match(map,/useAutomaticJourneyPoints\(unresolvedAddresses/);
 assert.match(map,/const saved=savedCustomerPoint\(s.id\)/);
 assert.match(map,/const previewRoad=useHeiGITRoute/);
 assert.match(map,/canLocate&&located.enabled/);
 assert.match(map,/missing===0&&markers.length&&previewPoints.every\(Boolean\)/);
 assert.match(map,/unconfirmed.length===0/);
 assert.match(map,/rota viária não será calculada para um ponto aproximado/);
 assert.match(map,/Sem ponto no mapa:/);
 assert.match(map,/\.\.\.\(current\?\[current\]:\[\]\),\.\.\.trace.flatMap/);
 assert.match(map,/<JourneyRouteLines road=\{displayedRoad\}/);
 assert.match(support,/refetchInterval:shift\?\.ended_at\?false:15000/);
});


test("driver tracker selection prefers linked Traccar and requires an explicit browser fallback",()=>{
 const fleet=readFileSync(new URL("../presentation/FleetWorkspace.tsx",import.meta.url),"utf8");
 const support=readFileSync(new URL("../presentation/JourneyMapSupport.tsx",import.meta.url),"utf8");
 const driver=readFileSync(new URL("../presentation/DriverPortal.tsx",import.meta.url),"utf8");
 assert.match(fleet,/setTracker\(preferred\?\.id\?\?""\)/);
 assert.match(fleet,/driver&&tracker==="phone"&&<p role="alert"/);
 assert.match(support,/"journey-map-points",org,shiftId,shift\?\.tracker_id/);
 assert.match(driver,/"driver-trip",org,shift.id,shift.tracker_id/);
});


test("ida e retorno são separados pelos índices de passagem, mesmo em ruas sobrepostas",async()=>{
 const {splitJourneyRoad}=await import("./journey-road.mjs");
 const geometry=[[0,0],[1,1],[2,2],[1,1],[0,0]];
 const result=splitJourneyRoad({geometry,way_points:[0,2,4]},true);
 assert.deepEqual(result.outbound,[[0,0],[1,1],[2,2]]);
 assert.deepEqual(result.returnPath,[[2,2],[1,1],[0,0]]);
 assert.equal(splitJourneyRoad({geometry},true).unsplit,true);
 assert.deepEqual(splitJourneyRoad({geometry},false).outbound,geometry);
 const styles=readFileSync(new URL("../presentation/JourneyRouteLines.tsx",import.meta.url),"utf8");
 assert.match(styles,/color:"#2563eb",weight:6/);
 assert.match(styles,/color:"#9333ea",weight:3/);
 assert.match(styles,/color:"#059669",weight:4,opacity:1,dashArray:"8 10"/);
 const ui=readFileSync(new URL("../presentation/RoutesWorkspace.tsx",import.meta.url),"utf8");
 assert.match(ui,/roadStops.every\(Boolean\)/);
 assert.match(ui,/<JourneyRouteLines road=\{displayedRoad\}/);
 const driver=readFileSync(new URL("../presentation/DriverPortal.tsx",import.meta.url),"utf8");
 assert.match(driver,/Localização ainda não confirmada pela gestão/);
 assert.match(driver,/maps\/search\/\?api=1&query=/);
});

test("busca completa inclui o bairro e o CEP, sem converter endereço aproximado em ponto exato",()=>{
 const address="Rodovia Alfa, 87, Bairro Exemplo, Cidade Exemplo, SE, 49142-230";
 const q=geoapifyQuery(address,"full_text");
 assert.match(q.text,/Bairro Exemplo/);
 assert.match(q.text,/49142-230/);
 const p={street:"Rodovia Alfa",housenumber:"87",city:"Cidade Exemplo",state_code:"SE",country_code:"br",result_type:"building",rank:{confidence:.95,confidence_building_level:.95,match_type:"full_match"}};
 assert.equal(classifyGeoapifyCandidate(address,p),null);
 assert.equal(classifyGeoapifyCandidate(address,{...p,postcode:"49142-230"}).exact,true);
});

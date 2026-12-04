// Local feedback only. These WAVs never enter the WebRTC microphone stream.
const RATE = 16000;
const KEYS = ['123','456','789','*0#'];
export function keypadFrequencies(digit: string): [number,number] | null {
  if (digit.length !== 1) return null;
  const row = KEYS.findIndex(keys => keys.includes(digit));
  return row < 0 ? null : [[697,770,852,941][row], [1209,1336,1477][KEYS[row].indexOf(digit)]];
}
function wave(seconds: number, sample: (t: number) => number) {
  const frames = Math.round(RATE * seconds);
  const buffer = new ArrayBuffer(44 + frames * 2), v = new DataView(buffer);
  const text = (offset: number, value: string) => [...value].forEach((c,i) => v.setUint8(offset+i,c.charCodeAt(0)));
  text(0,'RIFF'); v.setUint32(4,36+frames*2,true); text(8,'WAVE'); text(12,'fmt ');
  v.setUint32(16,16,true); v.setUint16(20,1,true); v.setUint16(22,1,true);
  v.setUint32(24,RATE,true); v.setUint32(28,RATE*2,true); v.setUint16(32,2,true); v.setUint16(34,16,true);
  text(36,'data'); v.setUint32(40,frames*2,true);
  for(let i=0;i<frames;i++) v.setInt16(44+2*i,Math.round(Math.max(-1,Math.min(1,sample(i/RATE)))*32767),true);
  return buffer;
}
const envelope=(t:number,length:number)=>Math.max(0,Math.min(1,t/0.008,(length-t)/0.012));
const sine=(f:number,t:number)=>Math.sin(2*Math.PI*f*t);
export function incomingRingtoneWave(){
  // Distinct two-pulse telephone ringtone, with a quiet interval.
  return wave(3.4,t=>{
    const offset=t<0.48?t:t>=0.68&&t<1.16?t-0.68:-1;
    return offset<0?0:envelope(offset,0.48)*0.28*(sine(440,offset)+sine(480,offset))*0.5;
  });
}
export function keypadWave(digit:string){
  const pair=keypadFrequencies(digit);
  return pair?wave(0.09,t=>envelope(t,0.09)*0.22*(sine(pair[0],t)+sine(pair[1],t))*0.5):null;
}
/** A single inserted digit, not a deletion, paste of many digits, or format change. */
export function insertedDialDigit(previous:string,next:string):string|null{
  const before=previous.replace(/\D/g,''),after=next.replace(/\D/g,'');
  if(after.length!==before.length+1)return null;
  let i=0;while(i<before.length&&before[i]===after[i])i++;
  return after.slice(0,i)+after.slice(i+1)===before?after[i]:null;
}
type AudioOutput = HTMLAudioElement & {sinkId?:string;setSinkId?:(id:string)=>Promise<void>};
export function createPhoneSounds(options:{getOutput:()=>HTMLAudioElement|null;onRingBlocked:(blocked:boolean)=>void}){
  const ring=new Audio() as AudioOutput, key=new Audio() as AudioOutput;
  const urls=new Map<string,string>();
  const makeUrl=(name:string,buffer:ArrayBuffer)=>{
    let url=urls.get(name);if(!url){url=URL.createObjectURL(new Blob([buffer],{type:'audio/wav'}));urls.set(name,url);}return url;
  };
  ring.src=makeUrl('ring',incomingRingtoneWave());ring.loop=true;ring.volume=0;
  key.volume=0.45;
  let disposed=false, ringing=false, ringGeneration=0,keyGeneration=0;
  let ringPlaying=false, preparing=false, primed=false;
  // Route each local sound to the same output selected for the phone. Serialize
  // native sink changes so a stale selection cannot override a newer one.
  let ringRoute=Promise.resolve(),keyRoute=Promise.resolve();
  let ringRouting=0,keyRouting=0;
  const route=(audio:AudioOutput,kind:'ring'|'key',valid:()=>boolean)=>{
    const requested=(options.getOutput() as AudioOutput|null)?.sinkId||'';
    const apply=async()=>{
      if(!valid())return;
      if((audio.sinkId||'')!==requested){
        if(!audio.setSinkId)throw Error('Output unavailable');
        await audio.setSinkId(requested);
      }
    };
    // Default/already-selected sink: play within the initiating user gesture.
    if((audio.sinkId||'')===requested && !(kind==='ring'?ringRouting:keyRouting))return null;
    if(kind==='ring')ringRouting++;else keyRouting++;
    const job=(kind==='ring'?ringRoute:keyRoute).catch(()=>{}).then(apply).finally(()=>{if(kind==='ring')ringRouting--;else keyRouting--;});
    if(kind==='ring')ringRoute=job;else keyRoute=job;
    return job;
  };
  const playRing=()=>{
    if(disposed||preparing||ringPlaying&&ringing)return;
    const version=++ringGeneration;
    preparing=true;
    const valid=()=>!disposed&&version===ringGeneration;
    const play=()=>{
      if(!valid())return;
      ring.volume=ringing?0.85:0;
      preparing=true;
      try{
        void ring.play().then(()=>{
          if(!valid())return;
          preparing=false;primed=true;
          ringPlaying=ringing;
          if(!ringing){ring.pause();ring.currentTime=0;}
          else options.onRingBlocked(false);
        }).catch(()=>{
          if(valid()){preparing=false;ringPlaying=false;primed=false;if(ringing)options.onRingBlocked(true);}
        });
      }catch{if(valid()){preparing=false;ringPlaying=false;if(ringing)options.onRingBlocked(true);}}
    };
    try{
      const pending=route(ring,'ring',valid);
      if(pending){void pending.then(play).catch(()=>{if(valid()){preparing=false;primed=false;if(ringing)options.onRingBlocked(true);}});}
      else play();
    }catch{if(valid()){preparing=false;primed=false;if(ringing)options.onRingBlocked(true);}}
  };
  const stopIncoming=()=>{
    if(disposed)return;
    ringing=false;ringGeneration++;preparing=false;ringPlaying=false;
    ring.volume=0;ring.pause();ring.currentTime=0;options.onRingBlocked(false);
  };
  const stopKey=()=>{keyGeneration++;key.pause();};
  return {
    prepare:()=>{if(!disposed&&!ringPlaying&&!preparing&&(ringing||!primed))playRing();},
    startIncoming:()=>{if(disposed||ringing)return;ringing=true;ringPlaying=false;preparing=false;ring.currentTime=0;playRing();},
    stopIncoming,
    digit:(digit:string)=>{
      if(disposed||ringing||!keypadFrequencies(digit))return;
      const version=++keyGeneration;
      key.pause();
      const valid=()=>!disposed&&version===keyGeneration&&!ringing;
      const play=()=>{
        if(!valid())return;
        try{
          key.pause();key.src=urls.get(digit)||makeUrl(digit,keypadWave(digit)!);
          key.currentTime=0;void key.play().catch(()=>{});
        }catch{/* Local feedback must never block SIP or typing. */}
      };
      try{const pending=route(key,'key',valid);if(pending)void pending.then(play).catch(()=>{});else play();}catch{}
    },
    stopKey,
    dispose:()=>{
      if(disposed)return;
      stopIncoming();stopKey();disposed=true;
      for(const audio of [ring,key]){audio.removeAttribute('src');audio.load();}
      for(const url of urls.values())URL.revokeObjectURL(url);
      urls.clear();
    },
  };
}

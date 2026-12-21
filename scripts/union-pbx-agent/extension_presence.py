"""Read-only AMI presence events. No action beyond loopback authentication.
The thread only collects events; signed requests stay in the agent's main thread.
"""
import datetime
import queue
import re
import socket
import threading
import time
from pathlib import Path

CONFIG = Path("/etc/union-pbx-agent/presence-manager.json")
INTERVAL = 600
ENDPOINT = re.compile(r"^(uw-[a-f0-9]{32}|union-301)$")
STATES = {"reachable":"online","unreachable":"offline","removed":"offline",
          "unknown":"unknown","unqualified":"unknown"}

def timestamp():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()

def contact_event(frame):
    if frame.get("event","").lower() != "contactstatus":
        return None
    endpoint = frame.get("endpointname") or frame.get("aor","")
    state = STATES.get(frame.get("contactstatus","").lower())
    if not ENDPOINT.fullmatch(endpoint) or state is None:
        return None   # Updated is a registration refresh, not a new session.
    return {"endpoint_name":endpoint,"state":state,"observed_at":timestamp()}

class Watcher:
    def __init__(self):
        self.events = queue.Queue(maxsize=1024)
        self.overflow = threading.Event()
        self.stop = threading.Event()
        self.connected = threading.Event()
        self.inventory = set()
        self.states = {}
        self.next_check = 0
        self.pending = None
        self.last_observation = {}
        self.retry_after = 0
        self.worker = threading.Thread(target=self.listen,daemon=True)
        self.worker.start()

    def enqueue(self,kind,event=None):
        try:
            self.events.put_nowait((kind,event))
        except queue.Full:
            self.overflow.set()

    def listen(self):
        from local_queue_reload import load_credentials, _Session
        while not self.stop.is_set():
            try:
                username,secret = load_credentials(CONFIG)
                with socket.create_connection(("127.0.0.1",5038),timeout=2) as conn:
                    conn.setsockopt(socket.SOL_SOCKET,socket.SO_KEEPALIVE,1)
                    if hasattr(socket,"TCP_KEEPIDLE"):
                        conn.setsockopt(socket.IPPROTO_TCP,socket.TCP_KEEPIDLE,30)
                        conn.setsockopt(socket.IPPROTO_TCP,socket.TCP_KEEPINTVL,10)
                        conn.setsockopt(socket.IPPROTO_TCP,socket.TCP_KEEPCNT,3)
                    session = _Session(conn,time.monotonic()+5)
                    session.request({"Action":"Login","Username":username,"Secret":secret,"Events":"on"})
                    buffer=session.buffer
                    self.connected.set()
                    self.enqueue("ready")
                    conn.settimeout(2)
                    while not self.stop.is_set():
                        if b"\r\n\r\n" not in buffer:
                            try:
                                part=conn.recv(4096)
                            except socket.timeout:
                                continue
                            if not part: raise OSError("AMI closed")
                            buffer+=part
                            if len(buffer)>65536: raise OSError("AMI frame too large")
                            continue
                        packet,buffer=buffer.split(b"\r\n\r\n",1)
                        fields={}
                        for line in packet.decode("utf-8",errors="replace").split("\r\n"):
                            key,sep,value=line.partition(":")
                            if sep: fields[key.strip().lower()]=value.strip()
                        event=contact_event(fields)
                        if event and event["endpoint_name"] in self.inventory: self.enqueue("event",event)
            except Exception:
                # No credentials, URIs, or raw manager data in logs.
                if self.connected.is_set():
                    self.connected.clear()
                    self.enqueue("lost")
                self.stop.wait(5)

    def sync_inventory(self,endpoints):
        endpoints=set(endpoints)
        if endpoints != self.inventory:
            self.inventory=endpoints
            self.states={e:s for e,s in self.states.items() if e in endpoints}
            self.last_observation={e:s for e,s in self.last_observation.items() if e in endpoints}
            self.next_check=0

    def _mark_unknown(self):
        return [{"endpoint_name":e,"state":"unknown","observed_at":timestamp()} for e in sorted(self.inventory)]

    def step(self,snapshot,report,wait=0):
        """One main-thread step. Retain failed reports for safe ordered retry."""
        if self.pending is not None:
            if time.monotonic()<self.retry_after:
                self.stop.wait(max(0,wait))
                return
            try:
                report(self.pending)
            except Exception:
                self.retry_after=time.monotonic()+5
                self.stop.wait(max(0,wait))
                return
            for item in self.pending:
                endpoint=item["endpoint_name"]
                if item["observed_at"]>=self.last_observation.get(endpoint,""):
                    self.states[endpoint]=item["state"]
                    self.last_observation[endpoint]=item["observed_at"]
            self.pending=None
        if not self.inventory or len(self.inventory)>120:
            self.stop.wait(max(0,wait))
            return
        if self.overflow.is_set():
            self.overflow.clear()
            while True:
                try:self.events.get_nowait()
                except queue.Empty:break
            self.pending=self._mark_unknown()
            self.next_check=0
            return
        try:
            kind,event=self.events.get_nowait()
        except queue.Empty:
            kind,event=None,None
        if kind=="lost":
            self.pending=self._mark_unknown()
            self.next_check=0
            return
        if kind=="ready":
            self.next_check=0
        elif kind=="event" and event["endpoint_name"] in self.inventory:
            # Managed endpoints have max_contacts=1. The legacy manual endpoint
            # may have multiple contacts; reconcile its aggregate on change.
            endpoint=event["endpoint_name"]
            if endpoint=="union-301":
                self.next_check=0
            elif event["observed_at"]>self.last_observation.get(endpoint,"") and self.states.get(endpoint)!=event["state"]:
                self.pending=[event]
                return
        if self.connected.is_set() and time.monotonic()>=self.next_check:
            self.next_check=time.monotonic()+INTERVAL
            try:
                observed=timestamp()
                self.pending=[{**item,"observed_at":observed} for item in snapshot(self.inventory)]
            except Exception:
                self.pending=self._mark_unknown()
                self.next_check=time.monotonic()+INTERVAL
            return
        if kind is None and wait>0:
            self.stop.wait(min(wait,0.25))

    def close(self):
        self.stop.set()

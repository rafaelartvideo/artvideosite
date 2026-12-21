import queue
import threading
import time
import unittest
from unittest.mock import patch
from extension_presence import Watcher, contact_event, INTERVAL

A="uw-"+"a"*32
B="uw-"+"b"*32

def watcher_fixture():
    w=Watcher.__new__(Watcher)
    w.events=queue.Queue()
    w.overflow=threading.Event()
    w.stop=threading.Event()
    w.connected=threading.Event()
    w.connected.set()
    w.inventory={A}
    w.states={}
    w.last_observation={}
    w.pending=None
    w.next_check=0
    w.retry_after=0
    return w

class EventPresenceTests(unittest.TestCase):
    def test_refresh_is_not_new_session(self):
        self.assertIsNone(contact_event({"event":"ContactStatus","endpointname":A,"contactstatus":"Updated"}))
        self.assertEqual(contact_event({"event":"ContactStatus","endpointname":A,"contactstatus":"Reachable"})["state"],"online")
        self.assertEqual(contact_event({"event":"ContactStatus","endpointname":A,"contactstatus":"Removed"})["state"],"offline")

    def test_one_snapshot_then_events_without_polling(self):
        w=watcher_fixture()
        snapshots=[]
        reports=[]
        def snapshot(endpoints):
            snapshots.append(endpoints)
            return [{"endpoint_name":A,"state":"offline"}]
        w.step(snapshot,reports.append)
        w.step(snapshot,reports.append)
        self.assertEqual(len(snapshots),1)
        self.assertEqual(INTERVAL,600)
        w.enqueue("event",contact_event({"event":"ContactStatus","endpointname":A,"contactstatus":"Reachable"}))
        w.step(snapshot,reports.append)
        w.step(snapshot,reports.append)
        self.assertEqual(len(snapshots),1)
        self.assertEqual(reports[-1][0]["state"],"online")
        w.enqueue("event",contact_event({"event":"ContactStatus","endpointname":A,"contactstatus":"Reachable"}))
        w.step(snapshot,reports.append)
        w.step(snapshot,reports.append)
        self.assertEqual(len(reports),2)
        w.enqueue("event",contact_event({"event":"ContactStatus","endpointname":B,"contactstatus":"Reachable"}))
        w.step(snapshot,reports.append)
        self.assertEqual(len(reports),2)

    def test_disconnect_marks_unknown_and_reconnect_reconciles(self):
        w=watcher_fixture()
        reports=[]
        calls=[]
        def snapshot(endpoints):
            calls.append(endpoints)
            return [{"endpoint_name":A,"state":"online"}]
        w.step(snapshot,reports.append)
        w.step(snapshot,reports.append)
        w.connected.clear()
        w.enqueue("lost")
        w.step(snapshot,reports.append)
        w.step(snapshot,reports.append)
        self.assertEqual(reports[-1][0]["state"],"unknown")
        self.assertEqual(len(calls),1)
        w.connected.set()
        w.enqueue("ready")
        w.step(snapshot,reports.append)
        w.step(snapshot,reports.append)
        self.assertEqual(len(calls),2)

if __name__=="__main__":
    unittest.main()

#!/usr/bin/env python3
"""Start an isolated loopback Redis, run meaningful integration tests, then stop it."""
from pathlib import Path
import argparse
import os
import socket
import subprocess
import sys
import tempfile
import time
import redis


def main() -> None:
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--redis-server',default='redis-server')
    parser.add_argument('--all-tests',action='store_true')
    args=parser.parse_args()
    with socket.socket() as sock:
        sock.bind(('127.0.0.1',0));port=sock.getsockname()[1]
    with tempfile.TemporaryDirectory(prefix='qinghe-redis-') as directory:
        process=subprocess.Popen([args.redis_server,'--bind','127.0.0.1','--port',str(port),'--save','','--appendonly','no','--dir',directory],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        url=f'redis://127.0.0.1:{port}/15'
        client=redis.Redis.from_url(url,socket_connect_timeout=.1,socket_timeout=.1)
        try:
            for _ in range(100):
                try:
                    if client.ping():break
                except redis.RedisError:
                    if process.poll() is not None:raise RuntimeError('Local Redis did not start')
                    time.sleep(.05)
            else:raise RuntimeError('Local Redis readiness timeout')
            print('Isolated real Redis ready on loopback; no data persistence.',flush=True)
            command=[sys.executable,'-m','pytest']
            if not args.all_tests:command+=['tests/python/test_redis_integration.py']
            result=subprocess.run(command,cwd=Path(__file__).resolve().parents[1],env={**os.environ,'REDIS_TEST_URL':url})
            sys.exit(result.returncode)
        finally:
            client.close();process.terminate()
            try:process.wait(timeout=5)
            except subprocess.TimeoutExpired:process.kill();process.wait()


if __name__=='__main__':main()

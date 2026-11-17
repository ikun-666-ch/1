#!/usr/bin/env python3
"""Reproducible before/after insertion example and road-level route diagram."""
from pathlib import Path
import argparse
import json
import sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import yaml
from app.geo.network import RoadNetwork
from app.planner.engine import Planner
from app.planner.models import Courier,Order


def main() -> None:
    root=Path(__file__).resolve().parents[1]
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--config',type=Path,default=root/'config/example.yaml')
    args=parser.parse_args()
    config=yaml.safe_load(args.config.read_text())
    network=RoadNetwork.from_config(config,root)
    pickup=[p for p in network.pois.values() if p.type=='pickup']
    delivery=[p for p in network.pois.values() if p.type=='delivery']
    if len(pickup)<2 or len(delivery)<2:
        raise ValueError('Demo requires two pickup and two delivery POIs')
    planner=Planner(network,[Courier('C001',pickup[1].node,config['planner']['capacity'])],config['planner']['walking_speed_mps'])
    planner.submit(Order('DEMO001',pickup[0].node,delivery[0].node))
    before=planner.plan_route('C001')
    planner.submit(Order('DEMO002',pickup[0].node,delivery[1].node,created_at=1))
    after=planner.plan_route('C001')
    result={'synthetic_network':str(network.graph.graph.get('synthetic','False')).lower()=='true','computed':True,'before':before,'after':after,'incremental_distance_m':after['total_distance_m']-before['total_distance_m']}
    output=root/'docs/results';output.mkdir(parents=True,exist_ok=True)
    (output/'route_demo.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
    fig,axes=plt.subplots(1,2,figsize=(11,5),layout='constrained')
    for ax,plan,title in zip(axes,[before,after],['Before new order','After insertion + or-opt']):
        for u,v,attrs in network.graph.edges(data=True):
            if str(u)>str(v):continue
            geom=attrs['geometry'];x,y=geom.xy;ax.plot(x,y,color='#d4ded6',linewidth=4,zorder=1)
        coordinates=plan['coordinates'];ax.plot([p[0] for p in coordinates],[p[1] for p in coordinates],color='#19866a',linewidth=2.5,zorder=2)
        for poi in network.pois.values():
            ax.scatter(poi.longitude,poi.latitude,s=32,color='#d4a252' if poi.type=='pickup' else '#7c9f8b',zorder=3)
            ax.annotate(poi.id,(poi.longitude,poi.latitude),xytext=(5,5),textcoords='offset points',fontsize=9)
        ax.set_title(f"{title}\n{plan['total_distance_m']:.1f} m | {plan['estimated_duration_s']/60:.1f} min")
        ax.set_xlabel('WGS84 longitude');ax.set_ylabel('WGS84 latitude');ax.ticklabel_format(useOffset=False);ax.tick_params(labelsize=8)
    fig.suptitle('Computed routing example on a SYNTHETIC network (not a real campus)',fontsize=12)
    folder=root/'docs/figures';folder.mkdir(parents=True,exist_ok=True);fig.savefig(folder/'route_insertion.png',dpi=180);plt.close(fig)
    print(json.dumps({'before_distance_m':before['total_distance_m'],'after_distance_m':after['total_distance_m'],'incremental_distance_m':result['incremental_distance_m'],'before_stops':[(s['order_id'],s['kind']) for s in before['stops']],'after_stops':[(s['order_id'],s['kind']) for s in after['stops']]},indent=2))


if __name__=='__main__':main()

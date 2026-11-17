#!/usr/bin/env python3
"""Run all strategies on exactly the same seeded Poisson order streams."""
from pathlib import Path
import argparse
import csv
import json
import sys
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import yaml
from app.geo.network import RoadNetwork
from app.planner.simulation import generate_scenario, run_scenario

STRATEGIES = ["fcfs", "nearest", "dynamic"]
LABELS = ["FCFS (one order)", "Nearest neighbor", "Insertion + or-opt"]
METRICS = [("total_distance_m",1000,"Walking distance (km)"),("average_delivery_s",60,"Mean delivery time (min)"),
           ("maximum_delivery_s",60,"Max delivery time (min)"),("load_cv",1,"Distance load CV (lower is balanced)")]


def main() -> None:
    root = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config",type=Path,default=root/"config/campus.yaml")
    parser.add_argument("--orders",type=int)
    parser.add_argument("--couriers",type=int)
    parser.add_argument("--rate",type=float,help="Poisson arrivals per minute")
    parser.add_argument("--seeds",type=int,nargs="+",help="One or more fixed random seeds")
    parser.add_argument("--output",type=Path,default=root/"docs/results")
    parser.add_argument("--figures",type=Path,default=root/"docs/figures")
    args = parser.parse_args()
    config = yaml.safe_load(args.config.read_text(encoding="utf-8"))
    settings = config["simulation"]
    network = RoadNetwork.from_config(config, root)
    orders = args.orders if args.orders is not None else settings["orders"]
    couriers = args.couriers if args.couriers is not None else settings["couriers"]
    rate = args.rate if args.rate is not None else settings["arrival_rate_per_minute"]
    seeds = args.seeds if args.seeds is not None else [settings["seed"]]
    if len(set(seeds)) != len(seeds):
        parser.error("Seeds must be distinct")
    rows: list[dict] = []
    details: list[dict] = []
    scenarios: list[dict] = []
    planner = config["planner"]
    for seed in seeds:
        scenario = generate_scenario(network,orders,couriers,rate,seed)
        scenarios.append({"seed":seed,"courier_nodes":scenario.courier_nodes,"orders":scenario.orders})
        for strategy in STRATEGIES:
            result = run_scenario(network,scenario,strategy,planner["capacity"],planner["walking_speed_mps"],planner["max_local_search_passes"])
            details.append(result)
            rows.append({key:value for key,value in result.items() if not isinstance(value,dict)})
            print(f'{strategy:8s} seed={seed} distance={result["total_distance_m"]/1000:.3f}km mean={result["average_delivery_s"]/60:.2f}min max={result["maximum_delivery_s"]/60:.2f}min CV={result["load_cv"]:.3f}',flush=True)
    args.output.mkdir(parents=True,exist_ok=True)
    args.figures.mkdir(parents=True,exist_ok=True)
    with (args.output/"simulation.csv").open("w",newline="",encoding="utf-8") as handle:
        writer = csv.DictWriter(handle,fieldnames=list(rows[0]));writer.writeheader();writer.writerows(rows)
    synthetic = str(network.graph.graph.get("synthetic", "False")).lower() == "true"
    metadata = {"computed":True,"synthetic_network":synthetic,"network_source":network.graph.graph.get("source"),
                "graph_fingerprint":network._fingerprint(),"seeds":seeds,"orders_per_seed":orders,"couriers":couriers,
                "arrival_rate_per_minute":rate,"capacity":planner["capacity"],"walking_speed_mps":planner["walking_speed_mps"],
                "max_local_search_passes":planner["max_local_search_passes"],"service_time_s":0,
                "waiting_included":True,"edge_locking":True,"scenarios":scenarios,"results":details}
    (args.output/"simulation.json").write_text(json.dumps(metadata,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    fig,axes = plt.subplots(2,2,figsize=(12,8),layout="constrained")
    colors = ["#c5d5ce","#82b2a1","#19866a"]
    for ax,(metric,scale,title) in zip(axes.flat,METRICS):
        values = [[row[metric]/scale for row in rows if row["strategy"]==s] for s in STRATEGIES]
        means = [np.mean(v) for v in values]
        stds = [np.std(v) for v in values]
        bars = ax.bar(range(3),means,color=colors,yerr=stds,capsize=4,width=.6)
        ax.set_xticks(range(3),["FCFS","Nearest","Dynamic"])
        ax.set_title(title,fontsize=11);ax.spines[["top","right"]].set_visible(False)
        ax.grid(axis="y",alpha=.15);ax.set_axisbelow(True)
        ax.bar_label(bars,fmt="%.2f",padding=7,fontsize=10)
        ax.margins(y=.2)
    fig.suptitle(f'{"Synthetic example" if synthetic else "Configured road"} network | {orders} orders, {couriers} couriers | seeds {seeds}\nComputed results; bars = mean, error bars = population SD; no optimality guarantee',fontsize=12)
    fig.savefig(args.figures/"simulation_comparison.png",dpi=180)
    plt.close(fig)
    print(f"Saved CSV/JSON to {args.output}; chart to {args.figures}")


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
import argparse
import json
import sys
import os
import pandas as pd
import matplotlib

# Use non-interactive backend so figures can be saved on headless servers
matplotlib.use('Agg')
import matplotlib.pyplot as plt
import seaborn as sns


def visualize_archery_scores(end_df, arrow_df, score_df):
    # defensive checks
    if 'DateShot' in score_df.columns:
        score_df = score_df.copy()
        score_df['DateShot'] = pd.to_datetime(score_df['DateShot'])
    else:
        print("Warning: 'DateShot' column not found in score_df. Skipping time plots.", file=sys.stderr)

    # Create a combined figure with two subplots: timeline and stacked bar
    fig, axes = plt.subplots(nrows=2, ncols=1, figsize=(12, 10))

    # 1. Total score timeline (if DateShot exists)
    if 'DateShot' in score_df.columns:
        sns.lineplot(ax=axes[0], data=score_df, x="DateShot", y="TotalScore", marker="o")
        axes[0].set_title("Tổng điểm mỗi round theo thời gian")
        axes[0].set_xlabel("Ngày bắn")
        axes[0].set_ylabel("Tổng điểm round")
        for label in axes[0].get_xticklabels():
            label.set_rotation(45)
    else:
        axes[0].text(0.5, 0.5, "No DateShot/TotalScore data available", ha='center', va='center')

    # 2. Stacked bar: arrow score distribution per End
    if {'EndID', 'Score'}.issubset(arrow_df.columns):
        arrow_counts = arrow_df.groupby(['EndID', 'Score']).size().reset_index(name='Count')
        pivot = arrow_counts.pivot(index='EndID', columns='Score', values='Count').fillna(0)

        # plot stacked bars on axes[1]
        pivot.plot(kind='bar', stacked=True, ax=axes[1])
        axes[1].set_title("Phân phối điểm mũi tên trong từng End")
        axes[1].set_xlabel("EndID")
        axes[1].set_ylabel("Số lượng mũi tên")
        axes[1].legend(title="Điểm")
    else:
        axes[1].text(0.5, 0.5, "No EndID/Score data available", ha='center', va='center')

    plt.tight_layout()
    return fig


def predict_next_score(arrow_df, arrows_per_round=18):
    # validate
    if 'Score' not in arrow_df.columns:
        raise ValueError("arrow_df must contain a 'Score' column")

    # compute frequency table (prefer numeric scores when possible)
    try:
        freq = arrow_df['Score'].astype(float).value_counts().sort_index()
    except Exception:
        freq = arrow_df['Score'].value_counts()

    # choose most frequent score (mode). If multiple modes, take the highest.
    if freq.empty:
        predicted_arrow_score = 0
    else:
        max_count = freq.max()
        modes = freq[freq == max_count].index.tolist()
        try:
            # try numeric sort
            modes_sorted = sorted(modes, key=lambda x: float(x), reverse=True)
            predicted_arrow_score = float(modes_sorted[0])
        except Exception:
            predicted_arrow_score = modes[0]

    predicted_round_total = predicted_arrow_score * arrows_per_round

    return {
        "predicted_arrow_score": predicted_arrow_score,
        "predicted_round_total": predicted_round_total,
        "frequency_table": freq.to_dict()
    }


def _read_input(path_or_dash):
    if path_or_dash == '-' or path_or_dash is None:
        # read CSV from stdin
        return pd.read_csv(sys.stdin)
    if not os.path.exists(path_or_dash):
        raise FileNotFoundError(f"File not found: {path_or_dash}")
    return pd.read_csv(path_or_dash)


def main():
    parser = argparse.ArgumentParser(description="Archery analysis tools: visualize and predict")
    parser.add_argument('--arrow-csv', dest='arrow_csv', help='Path to arrow CSV (or - for stdin)')
    parser.add_argument('--score-csv', dest='score_csv', help='Path to score CSV (used for visualization)')
    parser.add_argument('--arrows-per-round', dest='arrows_per_round', type=int, default=18)
    parser.add_argument('--mode', dest='mode', choices=['predict','visualize'], default='predict')
    args = parser.parse_args()

    if args.mode == 'predict':
        if not args.arrow_csv:
            print('Error: --arrow-csv is required for predict mode', file=sys.stderr)
            sys.exit(2)
        arrow_df = _read_input(args.arrow_csv)
        result = predict_next_score(arrow_df, arrows_per_round=args.arrows_per_round)
        print(json.dumps(result))

    elif args.mode == 'visualize':
        if not args.arrow_csv or not args.score_csv:
            print('Error: --arrow-csv and --score-csv are required for visualize mode', file=sys.stderr)
            sys.exit(2)
        arrow_df = _read_input(args.arrow_csv)
        score_df = _read_input(args.score_csv)
        # end_df is optional; pass empty DataFrame if missing
        end_df = pd.DataFrame()
        fig = visualize_archery_scores(end_df, arrow_df, score_df)
        out_path = getattr(args, 'out', None)
        if out_path:
            # ensure directory exists
            out_dir = os.path.dirname(out_path)
            if out_dir and not os.path.exists(out_dir):
                os.makedirs(out_dir, exist_ok=True)
            fig.savefig(out_path, bbox_inches='tight')
            print(out_path)
        else:
            fig.show()


if __name__ == '__main__':
    main()

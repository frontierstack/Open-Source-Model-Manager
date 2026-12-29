"""Designed charts from Python: a PNG and SVG with Altair, a poster style picture
with matplotlib, an interactive page with Plotly that works offline."""
from pathlib import Path

import altair as alt
import matplotlib.pyplot as plt
import pandas as pd
import plotly.graph_objects as go

OUT = Path('/workspace/artifacts')
OUT.mkdir(parents=True, exist_ok=True)
INK, PAPER, HOT, COOL = '#22223b', '#f8f4ec', '#d1495b', '#9db4c0'
df = pd.DataFrame({'city': ['Oslo', 'Lisbon', 'Vienna', 'Riga', 'Athens'], 'days': [74, 143, 98, 81, 151]}).sort_values('days')
best = df.iloc[-1]

# 1. Altair: say it in the title, color only what matters, label the bars
bars = alt.Chart(df).encode(y=alt.Y('city', sort='-x', title=None, axis=alt.Axis(ticks=False, domain=False, labelFontSize=14)), x=alt.X('days', axis=None))
chart = (bars.mark_bar(cornerRadiusEnd=5, height=30).encode(color=alt.condition(alt.datum.city == best.city, alt.value(HOT), alt.value(COOL)))
         + bars.mark_text(align='left', dx=8, fontSize=14, color=INK).encode(text='days'))
chart = chart.properties(width=560, height=230, background=PAPER, padding=28, title=alt.TitleParams(f'{best.city} has the most sunny days', subtitle='Days with more than 6 hours of sun', anchor='start', fontSize=22, subtitleFontSize=14, color=INK, offset=16)).configure_view(stroke=None)
chart.save(OUT / 'sun.png', scale_factor=2)
chart.save(OUT / 'sun.svg')

# 2. matplotlib without its default look
plt.rcParams.update({'font.family': 'Liberation Sans', 'text.color': INK, 'axes.edgecolor': INK})
fig, ax = plt.subplots(figsize=(8, 5), facecolor=PAPER)
ax.set_facecolor(PAPER)
ax.hlines(df.city, 0, df.days, color=COOL, lw=3)
ax.scatter(df.days, df.city, s=260, color=[HOT if c == best.city else INK for c in df.city], zorder=3)
for c, d in zip(df.city, df.days):
    ax.text(d + 5, c, f'{d}', va='center', fontsize=13)
ax.spines[['top', 'right', 'bottom', 'left']].set_visible(False)
ax.tick_params(length=0, labelsize=13)
ax.set_xticks([])
ax.set_xlim(0, df.days.max() * 1.15)
fig.suptitle('Sunny days per year', x=0.02, ha='left', fontsize=20, fontweight='bold')
fig.savefig(OUT / 'sun-poster.png', dpi=200, bbox_inches='tight', facecolor=PAPER)

# 3. Plotly: interactive, everything inside the file
f = go.Figure(go.Bar(x=df.days, y=df.city, orientation='h', marker_color=[HOT if c == best.city else COOL for c in df.city], hovertemplate='%{y}: %{x} days<extra></extra>'))
f.update_layout(title='Sunny days per year', paper_bgcolor=PAPER, plot_bgcolor=PAPER, font=dict(family='system-ui, sans-serif', size=15, color=INK), bargap=0.35, xaxis_showgrid=False, margin=dict(l=90, r=30, t=70, b=40))
f.write_html(OUT / 'sun.html', include_plotlyjs=True, config={'displayModeBar': False})
print('written:', *sorted(p.name for p in OUT.glob('sun*')))

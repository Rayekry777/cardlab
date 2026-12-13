<script lang="ts">
  let { small = false, variant = 'demo' }: { small?: boolean; variant?: 'demo' | 'nba' } = $props();
</script>

<div
  class="pack-art"
  class:small
  class:nba={variant === 'nba'}
  aria-label={variant === 'demo' ? 'CardLab Courtside 原创铝箔演示卡包' : 'NBA 产品档案示意包装'}
>
  <div class="pack-shine"></div>
  <div class="pack-seam top"></div>
  <div class="pack-seam bottom"></div>
  <div class="pack-top">
    <b>CARDLAB<span>®</span></b><span>EST. 2026<br />COLLECT MOMENTS</span>
  </div>
  <div class="pack-caption">
    {variant === 'demo' ? 'ORIGINAL VISUAL STUDIES' : 'BASKETBALL ARCHIVE'}
  </div>
  <div class="pack-title">COURT<br /><i>SIDE.</i></div>
  <div class="pack-orbit">
    <div class="basketball"><span></span><i></i></div>
    <div class="orbit-line one"></div>
    <div class="orbit-line two"></div>
  </div>
  <div class="pack-bottom">
    <div>
      <b>{variant === 'demo' ? '001' : '2025/26'}</b><span>CHROME / REFRACTOR / PRISM</span>
    </div>
    <strong>4<span>CARDS<br />PER PACK</span></strong>
  </div>
  <div class="pack-footer">
    {variant === 'demo'
      ? 'ORIGINAL DEMO · NOT AN OFFICIAL NBA PRODUCT'
      : 'PRODUCT PREVIEW · ARTWORK PENDING'}
  </div>
</div>

<style>
  .pack-art {
    width: 260px;
    aspect-ratio: 0.655;
    position: relative;
    background: linear-gradient(
      112deg,
      #c6ced0 0%,
      #f4f5e9 12%,
      #c9d9cb 25%,
      #e8f4da 40%,
      #dbe1e0 48%,
      #e1d4ec 60%,
      #b6c5c4 73%,
      #f5f5e9 89%,
      #c1c9cc
    );
    clip-path: polygon(
      0 0,
      4% 1%,
      8% 0,
      12% 1%,
      16% 0,
      20% 1%,
      24% 0,
      28% 1%,
      32% 0,
      36% 1%,
      40% 0,
      44% 1%,
      48% 0,
      52% 1%,
      56% 0,
      60% 1%,
      64% 0,
      68% 1%,
      72% 0,
      76% 1%,
      80% 0,
      84% 1%,
      88% 0,
      92% 1%,
      96% 0,
      100% 1%,
      100% 100%,
      96% 99%,
      92% 100%,
      88% 99%,
      84% 100%,
      80% 99%,
      76% 100%,
      72% 99%,
      68% 100%,
      64% 99%,
      60% 100%,
      56% 99%,
      52% 100%,
      48% 99%,
      44% 100%,
      40% 99%,
      36% 100%,
      32% 99%,
      28% 100%,
      24% 99%,
      20% 100%,
      16% 99%,
      12% 100%,
      8% 99%,
      4% 100%,
      0 99%
    );
    color: #18241e;
    isolation: isolate;
    text-align: left;
    box-shadow:
      inset 2px 0 4px #fff,
      inset -3px 0 5px #54696380;
  }
  .pack-shine {
    position: absolute;
    inset: 0;
    background:
      repeating-linear-gradient(88deg, #fff0 0 8px, #fff2 9px, #22392e08 10px, #fff0 12px),
      linear-gradient(112deg, #fff0 37%, #ffffffb0 43%, #fff0 49%);
    pointer-events: none;
    z-index: 3;
  }
  .pack-seam {
    position: absolute;
    left: 0;
    right: 0;
    height: 19px;
    background: repeating-linear-gradient(90deg, #fff5 0 2px, #31463d30 3px, #fff0 4px);
    border-block: 1px solid #71877a55;
  }
  .top {
    top: 5px;
  }
  .bottom {
    bottom: 5px;
  }
  .pack-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 36px 20px 0;
  }
  .pack-top b {
    font-size: 19px;
    font-weight: 900;
    letter-spacing: -1.4px;
  }
  .pack-top b span {
    vertical-align: top;
    font-size: 7px;
    margin-left: 2px;
  }
  .pack-top > span {
    font: 5px/1.5 var(--mono);
    text-align: right;
    letter-spacing: 1px;
  }
  .pack-caption {
    font: 7px var(--mono);
    letter-spacing: 2.2px;
    margin: 20px 20px 11px;
  }
  .pack-title {
    font-size: 66px;
    line-height: 0.91;
    letter-spacing: -5px;
    font-weight: 950;
    position: relative;
    z-index: 2;
    margin: 0 19px;
  }
  .pack-title i {
    font-style: normal;
    color: #284b3b;
  }
  .pack-orbit {
    height: 128px;
    position: relative;
    overflow: hidden;
    margin-top: -4px;
  }
  .basketball {
    position: absolute;
    width: 113px;
    height: 113px;
    border: 1px solid #50705a;
    border-radius: 50%;
    left: 75px;
    top: 7px;
    background: radial-gradient(circle at 30% 20%, #b5f16f88, #5e855044 60%, #33554444);
    box-shadow: inset -12px -8px 15px #375c2922;
  }
  .basketball:before,
  .basketball:after {
    content: '';
    position: absolute;
    border: 1px solid #50705a;
    inset: 0;
    border-radius: 50%;
    transform: rotate(-28deg) scaleX(0.43);
  }
  .basketball:after {
    transform: rotate(60deg) scaleX(0.43);
  }
  .basketball span {
    position: absolute;
    left: 50%;
    top: 0;
    bottom: 0;
    border-left: 1px solid #50705a;
    transform: rotate(40deg);
  }
  .basketball i {
    position: absolute;
    left: 0;
    right: 0;
    top: 50%;
    border-top: 1px solid #50705a;
    transform: rotate(40deg);
  }
  .orbit-line {
    position: absolute;
    width: 220px;
    height: 65px;
    border: 1px solid #64826b66;
    border-radius: 50%;
    top: 25px;
    left: 19px;
    transform: rotate(-28deg);
  }
  .orbit-line.two {
    transform: rotate(28deg);
    top: 35px;
  }
  .pack-bottom {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin: 2px 20px 0;
    border-top: 1px solid #61796b66;
    padding-top: 9px;
  }
  .pack-bottom b {
    display: block;
    font: 16px var(--mono);
    letter-spacing: 1px;
  }
  .pack-bottom div > span {
    display: block;
    font: 4.6px var(--mono);
    letter-spacing: 0.8px;
    margin-top: 5px;
  }
  .pack-bottom strong {
    font-size: 31px;
    display: flex;
    gap: 5px;
    align-items: center;
    line-height: 1;
  }
  .pack-bottom strong span {
    font: 5.5px/1.4 var(--mono);
    letter-spacing: 1px;
  }
  .pack-footer {
    font: 4.3px var(--mono);
    letter-spacing: 0.7px;
    margin: 10px 20px 0;
  }
  .small {
    width: 150px;
  }
  .small .pack-top {
    padding: 23px 12px 0;
  }
  .small .pack-top b {
    font-size: 12px;
    letter-spacing: -0.8px;
  }
  .small .pack-top > span {
    font-size: 3px;
  }
  .small .pack-caption {
    font-size: 4px;
    margin: 12px 12px 7px;
    letter-spacing: 1px;
  }
  .small .pack-title {
    font-size: 39px;
    letter-spacing: -3px;
    margin: 0 12px;
  }
  .small .pack-orbit {
    height: 72px;
    transform: scale(0.58);
    transform-origin: top left;
    width: 260px;
  }
  .small .pack-bottom {
    margin: 0 12px;
    padding-top: 6px;
  }
  .small .pack-bottom b {
    font-size: 10px;
  }
  .small .pack-bottom div > span {
    font-size: 2.7px;
  }
  .small .pack-bottom strong {
    font-size: 20px;
  }
  .small .pack-bottom strong span {
    font-size: 3px;
  }
  .small .pack-footer {
    font-size: 2.4px;
    margin: 6px 12px 0;
  }
  .small .pack-seam {
    height: 11px;
  }
  .nba {
    filter: hue-rotate(120deg) saturate(0.6);
  }
</style>

/**
 * ClinicalTempChart - 临床体温单组件
 * 零框架依赖、高保真、自包含样式的体温单渲染引擎，方便直接集成到各 HIS / EMR 系统中。
 */
function escapeTooltipHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

class ClinicalTempChart {
  /**
   * @param {HTMLElement} container 挂载组件的 DOM 容器
   * @param {Object} options 配置项
   */
  constructor(container, options = {}) {
    if (!container) {
      throw new Error('ClinicalTempChart: 挂载容器 container 不能为空');
    }
    this.container = container;
    
    // 合并默认配置
    this.options = Object.assign({
      showWeekControls: true, // 是否在顶部显示周次翻页与新增栏
      onWeekChange: null,     // 周次切换回调 (weekNum) => {}
      onPointClick: null,     // 点击体征数据点回调 (pointData) => {}
      onPointHover: null,     // 鼠标悬浮数据点回调 (pointData, event) => {}
      onRenderSuccess: null,  // 新增：渲染成功回调 (chartInstance, metadata) => {}
      onPrintBefore: null,    // 新增：打印前回调 (chartInstance) => {}
      onPrintAfter: null,     // 新增：打印后回调 (chartInstance) => {}
      theme: {}               // 新增：主题自定义
    }, options);

    // 默认主题色（临床标准红蓝三测单配色）
    const defaultTheme = {
      primaryColor: '#3b82f6',
      dangerColor: '#dc2626',
      textColor: '#0f172a',
      gridLineThinColor: '#cbd5e1',
      gridLineThickColor: '#475569',
      gridLineDayColor: '#dc2626',
      tempColor: '#1d4ed8',
      pulseColor: '#dc2626'
    };
    this.options.theme = Object.assign(defaultTheme, options.theme || {});

    this.patient = null;
    this.bottomFields = [];
    this.styleInjected = false;

    this.init();
  }

  /**
   * 初始化组件 DOM 结构并绑定内部事件
   */
  init() {
    this.injectStyles();
    
    // 清空挂载容器并创建组件主骨架
    this.container.innerHTML = '';
    
    this.wrapper = document.createElement('div');
    this.wrapper.className = 'clinical-temp-chart-wrapper';
    
    // 注入 CSS 主题变量以支持隔离定制
    const theme = this.options.theme;
    this.wrapper.style.setProperty('--temp-chart-primary', theme.primaryColor);
    this.wrapper.style.setProperty('--temp-chart-danger', theme.dangerColor);
    this.wrapper.style.setProperty('--temp-chart-text', theme.textColor);
    this.wrapper.style.setProperty('--temp-chart-grid-thin', theme.gridLineThinColor);
    this.wrapper.style.setProperty('--temp-chart-grid-thick', theme.gridLineThickColor);
    this.wrapper.style.setProperty('--temp-chart-grid-day', theme.gridLineDayColor);
    this.wrapper.style.setProperty('--temp-chart-temp-color', theme.tempColor);
    this.wrapper.style.setProperty('--temp-chart-pulse-color', theme.pulseColor);
    
    // 1. 周次控制器容器 (若配置开启则创建)
    if (this.options.showWeekControls) {
      this.controlsContainer = document.createElement('div');
      this.controlsContainer.className = 'clinical-temp-chart-controls';
      this.wrapper.appendChild(this.controlsContainer);
    }
    
    // 2. 纸张模拟外框
    this.paperSheet = document.createElement('div');
    this.paperSheet.className = 'clinical-temp-chart-paper';
    this.wrapper.appendChild(this.paperSheet);

    this.container.appendChild(this.wrapper);

    // 3. 全局唯一 Tooltip (如果页面上尚未创建，则在 body 附加)
    this.initTooltip();
    
    // 4. 绑定组件内部交互事件
    this.bindEvents();
  }

  /**
   * 动态向 document.head 注入组件专有 CSS 样式
   */
  injectStyles() {
    const styleId = 'clinical-temp-chart-injected-styles';
    let styleEl = document.getElementById(styleId);
    const created = !styleEl;
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = styleId;
    }
    styleEl.textContent = `
      /* 容器与纸张样式 */
      .clinical-temp-chart-wrapper {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 15px;
        width: fit-content;
        box-sizing: border-box;
      }
      .clinical-temp-chart-paper {
        width: 794px; /* A4 96 DPI 宽 */
        height: 1123px; /* A4 96 DPI 高 */
        background-color: #ffffff;
        box-shadow: 0 2px 12px rgba(15, 23, 42, 0.08);
        border-radius: 4px;
        position: relative;
        overflow: hidden;
        box-sizing: border-box;
        border: 1px solid #dbe4ee;
      }

      /* 内置周次控制器样式 */
      .clinical-temp-chart-controls {
        display: flex;
        align-items: center;
        gap: 12px;
        background-color: rgba(30, 41, 59, 0.75);
        backdrop-filter: blur(8px);
        padding: 8px 16px;
        border-radius: 30px;
        border: 1px solid rgba(255, 255, 255, 0.1);
        z-index: 5;
      }
      .clinical-temp-chart-controls button {
        background-color: var(--temp-chart-primary);
        border: none;
        color: white;
        padding: 6px 14px;
        border-radius: 15px;
        font-size: 13px;
        font-weight: 600;
        cursor: pointer;
        transition: all 0.2s;
      }
      .clinical-temp-chart-controls button:hover {
        filter: brightness(0.9);
        box-shadow: 0 0 8px var(--temp-chart-primary);
      }
      .clinical-temp-chart-controls button:disabled {
        background-color: #475569;
        color: #94a3b8;
        cursor: not-allowed;
        box-shadow: none;
      }
      .clinical-temp-chart-controls .week-label {
        font-size: 14px;
        font-weight: 700;
        color: #f8fafc;
        min-width: 70px;
        text-align: center;
        font-family: sans-serif;
      }

      /* Hover Tooltip 样式 */
      .clinical-temp-chart-tooltip {
        position: absolute;
        display: none;
        background: rgba(15, 23, 42, 0.95);
        backdrop-filter: blur(8px);
        border: 1px solid rgba(255, 255, 255, 0.15);
        border-radius: 8px;
        color: #f8fafc;
        padding: 10px 14px;
        font-size: 12px;
        line-height: 1.6;
        pointer-events: none;
        z-index: 10000;
        box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.5);
        font-family: sans-serif;
        transition: opacity 0.1s ease-out;
      }

      /* 交互点样式 */
      .interactive-point {
        cursor: pointer;
      }
      .interactive-point:hover {
        filter: drop-shadow(0px 0px 4px #3b82f6) brightness(1.2);
      }

      /* 独家内置：HIS 局部及批量打印适配 */
      @media print {
        /* 自包含 A4 纸张尺寸与边距设置 */
        @page {
          size: A4;
          margin: 0 !important;
        }

        /* 宿主 body / html 强制重置，防止 flex 布局、高度溢出或背景干扰 */
        html, body {
          margin: 0 !important;
          padding: 0 !important;
          height: auto !important;
          min-height: auto !important;
          overflow: visible !important;
          display: block !important;
          background-color: #ffffff !important;
          background: #ffffff !important;
          -webkit-print-color-adjust: exact !important;
          print-color-adjust: exact !important;
        }

        body.clinical-temp-chart-printing-active {
          display: block !important;
        }

        /* 单人局部打印：隐藏 body 下所有的其他直接子节点 */
        body.clinical-temp-chart-printing-active > * {
          display: none !important;
        }
        /* 强制将被打印的图表显示为 A4 大小且在 normal flow 中独占一页 */
        body.clinical-temp-chart-printing-active .clinical-temp-chart-printing-target {
          display: block !important;
          position: relative !important;
          width: 210mm !important;
          height: 297mm !important;
          margin: 0 auto !important;
          padding: 0 !important;
          box-sizing: border-box !important;
          page-break-inside: avoid !important;
          page-break-after: avoid !important;
          break-inside: avoid !important;
          break-after: avoid !important;
        }

        /* 普适打印布局：确保在任何打印状态下，组件内部容器均铺满宿主 */
        .clinical-temp-chart-wrapper {
          width: 100% !important;
          height: 100% !important;
          display: block !important;
          margin: 0 !important;
          padding: 0 !important;
        }
        .clinical-temp-chart-paper {
          width: 210mm !important; /* 强制为 A4 物理宽度，消除像素换算偏差造成的右侧大空白 */
          height: 297mm !important;
          margin: 0 !important;
          padding: 0 !important;
          box-shadow: none !important;
          border: none !important;
          border-radius: 0 !important;
          background: #ffffff !important;
          page-break-inside: avoid !important;
          break-inside: avoid !important;
          -webkit-print-color-adjust: exact !important;
          print-color-adjust: exact !important;
        }

        /* 隐藏打印模式下的组件控制器与提示框 */
        .clinical-temp-chart-controls,
        .clinical-temp-chart-tooltip {
          display: none !important;
        }
      }
    `;
    document.head.appendChild(styleEl);
    this.styleInjected = created || true;
  }

  /**
   * 初始化 Tooltip 浮层 (全局唯一，防重叠)
   */
  initTooltip() {
    let tooltip = document.getElementById('clinical-temp-chart-tooltip');
    if (!tooltip) {
      tooltip = document.createElement('div');
      tooltip.id = 'clinical-temp-chart-tooltip';
      tooltip.className = 'clinical-temp-chart-tooltip';
      document.body.appendChild(tooltip);
    }
    this.tooltip = tooltip;
  }

  /**
   * 绑定事件委托 (Tooltip Hover, Click)
   */
  bindEvents() {
    // 1. Tooltip Hover 悬浮显示与移动
    this.paperSheet.addEventListener('mouseover', (e) => {
      const target = e.target.closest('.interactive-point');
      if (target) {
        const html = target.getAttribute('data-tooltip');
        if (html) {
          this.tooltip.innerHTML = html;
          this.tooltip.style.display = 'block';
          
          if (this.options.onPointHover) {
            this.options.onPointHover(target.dataset, e);
          }

          // 广播 CustomEvent
          const ev = new CustomEvent('clinical-temp-chart:hover', {
            detail: { dataset: Object.assign({}, target.dataset), originalEvent: e },
            bubbles: true,
            composed: true
          });
          this.container.dispatchEvent(ev);
        }
      }
    });

    this.paperSheet.addEventListener('mousemove', (e) => {
      if (this.tooltip && this.tooltip.style.display === 'block') {
        const offset = 15;
        this.tooltip.style.left = `${e.pageX + offset}px`;
        this.tooltip.style.top = `${e.pageY + offset}px`;
      }
    });

    this.paperSheet.addEventListener('mouseout', (e) => {
      const target = e.target.closest('.interactive-point');
      if (target) {
        this.tooltip.style.display = 'none';
      }
    });

    // 2. 数据点 Click 回调与事件广播
    this.paperSheet.addEventListener('click', (e) => {
      const target = e.target.closest('.interactive-point');
      if (target) {
        const rawData = target.getAttribute('data-tooltip') || '';
        const payload = {
          element: target,
          tooltipContent: rawData,
          dataset: Object.assign({}, target.dataset)
        };

        if (this.options.onPointClick) {
          this.options.onPointClick(payload);
        }

        // 广播 CustomEvent
        const ev = new CustomEvent('clinical-temp-chart:click', {
          detail: payload,
          bubbles: true,
          composed: true
        });
        this.container.dispatchEvent(ev);
      }
    });
  }

  /**
   * 渲染周次翻页控制器 DOM 并绑定事件
   */
  renderWeekControls() {
    if (!this.controlsContainer) return;
    
    const curWeek = this.patient.config.currentWeek || 1;
    
    this.controlsContainer.innerHTML = '';

    const btnPrev = document.createElement('button');
    btnPrev.id = 'btnPrevWeek';
    btnPrev.textContent = '上一周';
    btnPrev.disabled = curWeek <= 1;
    btnPrev.onclick = () => this.prevWeek();
    this.controlsContainer.appendChild(btnPrev);

    const weekLabel = document.createElement('span');
    weekLabel.className = 'week-label';
    weekLabel.textContent = `第 ${curWeek} 周`;
    this.controlsContainer.appendChild(weekLabel);

    const btnNext = document.createElement('button');
    btnNext.id = 'btnNextWeek';
    btnNext.textContent = '下一周';
    btnNext.onclick = () => this.nextWeek();
    this.controlsContainer.appendChild(btnNext);

    const btnAdd = document.createElement('button');
    btnAdd.textContent = '+ 新增一周';
    btnAdd.onclick = () => {
      this.patient.config.currentWeek = curWeek + 1;
      this.update(this.patient, this.bottomFields);
      if (this.options.onWeekChange) {
        this.options.onWeekChange(this.patient.config.currentWeek);
      }
      
      // 提示
      const baseStartDateStr = this.patient.config.startDate || this.patient.patientInfo.admissionDate || new Date().toISOString().split('T')[0];
      const baseStartDate = new Date(baseStartDateStr);
      const chartStartDate = new Date(baseStartDate.getTime() + (this.patient.config.currentWeek - 1) * 7 * 24 * 3600 * 1000);
      alert(`已跳转到新的一周 (第 ${this.patient.config.currentWeek} 周)，起始日期为: ${chartStartDate.toISOString().split('T')[0]}`);
    };
    this.controlsContainer.appendChild(btnAdd);
  }

  /**
   * 动态传入数据并重绘图表与翻页状态
   * @param {Object} patient 患者数据 JSON 对象
   * @param {Array} bottomFields 底部表单定义字段数组
   */
  update(patient, bottomFields) {
    if (!patient) return;
    this.patient = patient;
    this.bottomFields = bottomFields || [];

    // 防御处理周次
    if (!this.patient.config) this.patient.config = {};
    if (!this.patient.config.currentWeek) this.patient.config.currentWeek = 1;

    // 1. 重渲染周次翻页组件
    if (this.options.showWeekControls) {
      this.renderWeekControls();
    }

    // 2. 渲染体温单 SVG
    const svgElement = this.generateSVG();
    this.paperSheet.innerHTML = '';
    this.paperSheet.appendChild(svgElement);

    // 触发渲染成功回调及 CustomEvent 广播
    const metadata = this.getChartMetadata();
    if (this.options.onRenderSuccess) {
      this.options.onRenderSuccess(this, metadata);
    }
    const renderedEv = new CustomEvent('clinical-temp-chart:rendered', {
      detail: { chart: this, metadata },
      bubbles: true,
      composed: true
    });
    this.container.dispatchEvent(renderedEv);
  }

  /**
   * 手动设置周次
   */
  setWeek(weekNum) {
    if (weekNum < 1 || !this.patient) return;
    this.patient.config.currentWeek = weekNum;
    this.update(this.patient, this.bottomFields);
    if (this.options.onWeekChange) {
      this.options.onWeekChange(weekNum);
    }
  }

  /**
   * 上一周
   */
  prevWeek() {
    const cur = this.patient ? (this.patient.config.currentWeek || 1) : 1;
    if (cur > 1) {
      this.setWeek(cur - 1);
    }
  }

  /**
   * 下一周
   */
  nextWeek() {
    const cur = this.patient ? (this.patient.config.currentWeek || 1) : 1;
    this.setWeek(cur + 1);
  }

  /**
   * 调起 A4 规格图表局部打印模式
   */
  print() {
    if (!this.paperSheet) return;

    // 触发生命周期回调与 CustomEvent 广播
    if (this.options.onPrintBefore) {
      this.options.onPrintBefore(this);
    }
    const beforeEv = new CustomEvent('clinical-temp-chart:print-before', {
      detail: { chart: this },
      bubbles: true,
      composed: true
    });
    this.container.dispatchEvent(beforeEv);

    // 1. 创建一个隐藏的占位符插入当前父容器中，防止组件在 DOM 树中被移除导致上下文丢失
    const placeholder = document.createElement('div');
    placeholder.style.display = 'none';
    this.paperSheet.parentNode.insertBefore(placeholder, this.paperSheet);

    // 2. 将真正需要打印渲染的 paperSheet 暂存并挂载到 body 下作为直系子节点
    const originalParent = this.paperSheet.parentNode;
    document.body.appendChild(this.paperSheet);

    // 3. 添加打印占位类名和 body 的打印激活类名
    this.paperSheet.classList.add('clinical-temp-chart-printing-target');
    document.body.classList.add('clinical-temp-chart-printing-active');

    // 4. 定义通用的 DOM 结构恢复函数
    let restored = false;
    const restoreDOM = () => {
      if (restored) return;
      restored = true;
      
      // 移回原先的父节点，排在占位节点前
      if (placeholder.parentNode) {
        originalParent.insertBefore(this.paperSheet, placeholder);
        placeholder.remove();
      }
      
      // 移除样式类
      this.paperSheet.classList.remove('clinical-temp-chart-printing-target');
      document.body.classList.remove('clinical-temp-chart-printing-active');
      
      window.removeEventListener('afterprint', restoreDOM);

      // 触发生命周期回调与 CustomEvent 广播
      if (this.options.onPrintAfter) {
        this.options.onPrintAfter(this);
      }
      const afterEv = new CustomEvent('clinical-temp-chart:print-after', {
        detail: { chart: this },
        bubbles: true,
        composed: true
      });
      this.container.dispatchEvent(afterEv);
    };

    // 5. 监听打印窗口关闭事件，并辅以超时安全兜底 (以防部分环境下 afterprint 不触发)
    window.addEventListener('afterprint', restoreDOM);
    setTimeout(restoreDOM, 1000);

    // 6. 调起系统打印面板
    window.print();
  }

  /**
   * 销毁组件，清理事件监听与 DOM 结构
   */
  destroy() {
    // 隐藏 Tooltip
    if (this.tooltip) {
      this.tooltip.style.display = 'none';
    }
    
    // 移除容器内 DOM
    this.container.innerHTML = '';
    
    // 注：注入 head 的 CSS 样式无需移除，可供后续组件复用
  }

  // ==========================================
  // 下为核心高保真 SVG 绘制渲染引擎 (移植自原 chart-renderer.js)
  // ==========================================
  
  generateSVG() {
    const patient = this.patient;
    const bottomFields = this.bottomFields;

    // 计算当周实际的 startDate 偏移
    const currentWeek = patient.config.currentWeek || 1;
    const baseStartDateStr = patient.config.startDate || patient.patientInfo.admissionDate || new Date().toISOString().split('T')[0];
    const baseStartDate = new Date(baseStartDateStr);
    const chartStartDate = new Date(baseStartDate.getTime() + (currentWeek - 1) * 7 * 24 * 3600 * 1000);

    // 1. 常量定义与网格物理坐标计算
    const SVG_W = 794;  // A4 宽
    const SVG_H = 1123; // A4 高
    
    const X_START = 40;        // 表格左侧起点
    const LABEL_COL_W = 84;    // 行名 Label 栏宽度
    const X_GRID_START = 124;  // 数据网格起点
    const COL_W = 15;          // 每个小时列宽
    const DAY_W = 90;          // 每天宽 (6 列)
    const X_GRID_END = X_GRID_START + 7 * DAY_W; // 右侧终点
    
    const Y_HOSPITAL = 45;     // 医院名 Y
    const Y_TITLE = 80;        // "体温单" 标题 Y
    const Y_PATIENT_INFO = 115; // 患者基本信息 Y
    
    const Y_TABLE_TOP = 135;   // 表格上边界
    const Y_ROW_DATE = 165;    // 日期行底
    const Y_ROW_ADMDAY = 195;  // 住院天数行底
    const Y_ROW_SUGDAY = 225;  // 手术后天数行底
    const Y_ROW_HOURS = 255;   // 时间小时行底
    
    const Y_GRID_TOP = 255;    // 体温网格顶部 (42℃)
    const ROW_H = 13;          // 每小格高 13px (0.2℃)
    const Y_GRID_BOT = Y_GRID_TOP + 35 * ROW_H; // 网格底部 (35℃)
    
    const Y_RESP_BOT = Y_GRID_BOT + 35; // 呼吸行底部
    const Y_BOTTOM_START = Y_RESP_BOT; // 底部栏表格起点
    const BOTTOM_ROW_H = 28;    // 底部表格每行高

    // 创建 SVG 元素
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', `0 0 ${SVG_W} ${SVG_H}`);
    svg.setAttribute('width', '100%');
    svg.setAttribute('height', '100%');
    svg.style.backgroundColor = '#ffffff';

    // 定义高保真内联 SVG 样式
    const style = document.createElementNS('http://www.w3.org/2000/svg', 'style');
    style.textContent = `
      .text-title { font-family: "PingFang SC", "Microsoft YaHei", sans-serif; font-weight: bold; fill: var(--temp-chart-text, #000000); text-anchor: middle; }
      .text-info { font-family: "PingFang SC", sans-serif; font-size: 12px; fill: var(--temp-chart-text, #000000); }
      .text-axis-label { font-family: sans-serif; font-size: 11px; fill: var(--temp-chart-text, #333333); }
      .text-axis-temp { fill: var(--temp-chart-temp-color, #1d4ed8); }
      .text-axis-pulse { fill: var(--temp-chart-pulse-color, #dc2626); }
      .text-cell { font-family: sans-serif; font-size: 11px; fill: var(--temp-chart-text, #000000); text-anchor: middle; dominant-baseline: middle; }
      .text-event { font-family: "PingFang SC", sans-serif; font-size: 11px; font-weight: bold; fill: var(--temp-chart-danger, #dc2626); text-anchor: start; writing-mode: vertical-rl; letter-spacing: 2px; }
      .grid-line-thick { stroke: var(--temp-chart-grid-thick, #475569); stroke-width: 1px; }
      .grid-line-thin { stroke: var(--temp-chart-grid-thin, #cbd5e1); stroke-width: 0.6px; }
      .grid-line-day { stroke: var(--temp-chart-grid-day, #dc2626); stroke-width: 1.3px; }
      .grid-line-normal-temp { stroke: var(--temp-chart-grid-day, #dc2626); stroke-width: 1.5px; }
      .axis-line { stroke: var(--temp-chart-grid-thick, #475569); stroke-width: 1.3px; }
      .line-temp { stroke: var(--temp-chart-temp-color, #1d4ed8); stroke-width: 1.6px; fill: none; }
      .line-pulse { stroke: var(--temp-chart-pulse-color, #dc2626); stroke-width: 1.6px; fill: none; }
      .line-heart-rate { stroke: var(--temp-chart-pulse-color, #dc2626); stroke-width: 1.5px; stroke-dasharray: 4 2; fill: none; }
      .line-pulse-deficit { stroke: var(--temp-chart-pulse-color, #dc2626); stroke-width: 1.2px; }
      .line-cooling { stroke: var(--temp-chart-pulse-color, #dc2626); stroke-width: 1.2px; stroke-dasharray: 3 3; }
    `;
    svg.appendChild(style);

    // 2. 绘制页眉 (Title & Patient Info)
    const drawHeader = () => {
      const hospitalName = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      hospitalName.setAttribute('class', 'text-title');
      hospitalName.setAttribute('x', `${SVG_W / 2}`);
      hospitalName.setAttribute('y', `${Y_HOSPITAL}`);
      hospitalName.setAttribute('font-size', '20');
      hospitalName.textContent = (patient.patientInfo.organizationName || '综合医院').trim();
      svg.appendChild(hospitalName);

      const chartTitle = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      chartTitle.setAttribute('class', 'text-title');
      chartTitle.setAttribute('x', `${SVG_W / 2}`);
      chartTitle.setAttribute('y', `${Y_TITLE}`);
      chartTitle.setAttribute('font-size', '24');
      chartTitle.setAttribute('letter-spacing', '8');
      chartTitle.textContent = '体 温 单';
      svg.appendChild(chartTitle);

      const infoFields = [
        { label: '姓名：', val: patient.patientInfo.name, x: X_START },
        { label: '性别：', val: patient.patientInfo.gender, x: X_START + 112 },
        { label: '年龄：', val: patient.patientInfo.age, x: X_START + 178 },
        { label: '科室：', val: patient.patientInfo.department, x: X_START + 244 },
        { label: '床号：', val: patient.patientInfo.bedNo, x: X_START + 368 },
        { label: '住院号：', val: patient.patientInfo.admissionNo, x: X_START + 444 },
        { label: '入院日期：', val: patient.patientInfo.admissionDate, x: X_GRID_END - 134 }
      ];
      infoFields.forEach(f => {
        const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        text.setAttribute('class', 'text-info');
        text.setAttribute('x', `${f.x}`);
        text.setAttribute('y', `${Y_PATIENT_INFO}`);
        
        const tLabel = document.createElementNS('http://www.w3.org/2000/svg', 'tspan');
        tLabel.textContent = f.label;
        const tValue = document.createElementNS('http://www.w3.org/2000/svg', 'tspan');
        tValue.setAttribute('font-weight', 'bold');
        tValue.textContent = f.val || '--';
        
        text.appendChild(tLabel);
        text.appendChild(tValue);
        svg.appendChild(text);
      });
    };
    drawHeader();

    // 3. 绘制主体网格表格
    const drawGrid = () => {
      const headerRowYs = [Y_TABLE_TOP, Y_ROW_DATE, Y_ROW_ADMDAY, Y_ROW_SUGDAY, Y_ROW_HOURS];
      headerRowYs.forEach(y => {
        const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        line.setAttribute('x1', `${X_START}`);
        line.setAttribute('y1', `${y}`);
        line.setAttribute('x2', `${X_GRID_END}`);
        line.setAttribute('y2', `${y}`);
        line.setAttribute('class', y === Y_TABLE_TOP || y === Y_ROW_HOURS ? 'grid-line-thick' : 'grid-line-thin');
        svg.appendChild(line);
      });

      for (let j = 0; j <= 35; j++) {
        const y = Y_GRID_TOP + j * ROW_H;
        const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        line.setAttribute('x1', `${X_GRID_START}`);
        line.setAttribute('y1', `${y}`);
        line.setAttribute('x2', `${X_GRID_END}`);
        line.setAttribute('y2', `${y}`);
        
        if (j % 5 === 0) {
          if (j === 25) { // 37℃ 绘制生理常温线 (蓝色虚线)
            line.setAttribute('class', 'grid-line-normal-temp');
          } else {
            line.setAttribute('class', 'grid-line-thick');
          }
        } else {
          line.setAttribute('class', 'grid-line-thin');
        }
        svg.appendChild(line);
      }

      const respLine = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      respLine.setAttribute('x1', `${X_START}`);
      respLine.setAttribute('y1', `${Y_RESP_BOT}`);
      respLine.setAttribute('x2', `${X_GRID_END}`);
      respLine.setAttribute('y2', `${Y_RESP_BOT}`);
      respLine.setAttribute('class', 'grid-line-thick');
      svg.appendChild(respLine);

      for (let i = 0; i <= 42; i++) {
        const x = X_GRID_START + i * COL_W;
        const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        line.setAttribute('x1', `${x}`);
        line.setAttribute('x2', `${x}`);
        
        if (i % 6 === 0) {
          line.setAttribute('y1', `${Y_TABLE_TOP}`);
          line.setAttribute('y2', `${Y_RESP_BOT}`);
          line.setAttribute('class', 'grid-line-day');
        } else {
          line.setAttribute('y1', `${Y_ROW_SUGDAY}`);
          line.setAttribute('y2', `${Y_RESP_BOT}`);
          line.setAttribute('class', 'grid-line-thin');
        }
        svg.appendChild(line);
      }

      const leftBorder = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      leftBorder.setAttribute('x1', `${X_START}`);
      leftBorder.setAttribute('y1', `${Y_TABLE_TOP}`);
      leftBorder.setAttribute('x2', `${X_START}`);
      leftBorder.setAttribute('y2', `${Y_RESP_BOT}`);
      leftBorder.setAttribute('class', 'axis-line');
      svg.appendChild(leftBorder);
    };
    drawGrid();

    // 4. 绘制坐标轴及侧边行标
    const drawAxes = () => {
      const tempLabels = [42, 41, 40, 39, 38, 37, 36, 35];
      tempLabels.forEach((t, index) => {
        const y = Y_GRID_TOP + index * 5 * ROW_H;
        const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        text.setAttribute('class', 'text-axis-label text-axis-temp');
        text.setAttribute('x', `${X_GRID_START - 6}`);
        text.setAttribute('y', `${y + 4}`);
        text.setAttribute('text-anchor', 'end');
        text.textContent = t.toString();
        svg.appendChild(text);
      });

      const tempUnit1 = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      tempUnit1.setAttribute('class', 'text-axis-label text-axis-temp');
      tempUnit1.setAttribute('x', `${X_START + LABEL_COL_W / 2}`);
      tempUnit1.setAttribute('y', `${Y_GRID_TOP + 15}`);
      tempUnit1.setAttribute('text-anchor', 'middle');
      tempUnit1.setAttribute('font-weight', 'bold');
      tempUnit1.textContent = '体温';
      svg.appendChild(tempUnit1);

      const tempUnit2 = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      tempUnit2.setAttribute('class', 'text-axis-label text-axis-temp');
      tempUnit2.setAttribute('x', `${X_START + LABEL_COL_W / 2}`);
      tempUnit2.setAttribute('y', `${Y_GRID_TOP + 30}`);
      tempUnit2.setAttribute('text-anchor', 'middle');
      tempUnit2.setAttribute('font-weight', 'bold');
      tempUnit2.textContent = '(℃)';
      svg.appendChild(tempUnit2);

      const pulseLabels = [180, 160, 140, 120, 100, 80, 60, 40];
      pulseLabels.forEach((p, index) => {
        const y = Y_GRID_TOP + index * 5 * ROW_H;
        const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        text.setAttribute('class', 'text-axis-label text-axis-pulse');
        text.setAttribute('x', `${X_GRID_END + 6}`);
        text.setAttribute('y', `${y + 4}`);
        text.setAttribute('text-anchor', 'start');
        text.textContent = p.toString();
        svg.appendChild(text);
      });

      const pulseUnit1 = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      pulseUnit1.setAttribute('class', 'text-axis-label text-axis-pulse');
      pulseUnit1.setAttribute('x', '772');
      pulseUnit1.setAttribute('y', `${Y_GRID_TOP + 15}`);
      pulseUnit1.setAttribute('text-anchor', 'middle');
      pulseUnit1.setAttribute('font-weight', 'bold');
      pulseUnit1.textContent = '脉搏';
      svg.appendChild(pulseUnit1);

      const pulseUnit2 = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      pulseUnit2.setAttribute('class', 'text-axis-label text-axis-pulse');
      pulseUnit2.setAttribute('x', '772');
      pulseUnit2.setAttribute('y', `${Y_GRID_TOP + 30}`);
      pulseUnit2.setAttribute('text-anchor', 'middle');
      pulseUnit2.setAttribute('font-weight', 'bold');
      pulseUnit2.textContent = '(次/分)';
      svg.appendChild(pulseUnit2);

      const labelX = X_START + LABEL_COL_W / 2;
      const rowLabels = [
        { name: '日  期', y: Y_TABLE_TOP + 18 },
        { name: '住院天数', y: Y_ROW_DATE + 18 },
        { name: '手术后天数', y: Y_ROW_ADMDAY + 18 },
        { name: '时  间', y: Y_ROW_SUGDAY + 18 },
        { name: '呼  吸', y: Y_GRID_BOT + 15 },
        { name: '(次/分)', y: Y_GRID_BOT + 28 }
      ];
      rowLabels.forEach(lbl => {
        const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        text.setAttribute('class', 'text-axis-label');
        text.setAttribute('x', `${labelX}`);
        text.setAttribute('y', `${lbl.y}`);
        text.setAttribute('text-anchor', 'middle');
        text.setAttribute('font-weight', 'bold');
        text.textContent = lbl.name;
        svg.appendChild(text);
      });
    };
    drawAxes();

    // 5. 填充头部栏目数据
    const fillHeadersData = () => {
      const startDate = chartStartDate;
      const admissionDate = new Date(patient.patientInfo.admissionDate);
      const timeAxisType = patient.config.timeAxisType;

      let lastMonth = -1;
      let lastYear = -1;

      for (let k = 0; k < 7; k++) {
        const current = new Date(startDate.getTime() + k * 24 * 3600 * 1000);
        const year = current.getFullYear();
        const month = current.getMonth() + 1;
        const dateVal = current.getDate();

        const dayX = X_GRID_START + k * DAY_W + DAY_W / 2;

        let dateStr = '';
        if (k === 0 || month !== lastMonth || year !== lastYear) {
          dateStr = `${year}-${month.toString().padStart(2, '0')}-${dateVal.toString().padStart(2, '0')}`;
          lastMonth = month;
          lastYear = year;
        } else {
          dateStr = dateVal.toString().padStart(2, '0');
        }
        const tDate = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        tDate.setAttribute('class', 'text-cell');
        tDate.setAttribute('x', `${dayX}`);
        tDate.setAttribute('y', `${Y_TABLE_TOP + 15}`);
        tDate.setAttribute('font-size', dateStr.length > 5 ? '9.5' : '11');
        tDate.textContent = dateStr;
        svg.appendChild(tDate);

        const diffMs = current.getTime() - admissionDate.getTime();
        const diffDays = Math.floor(diffMs / (24 * 3600 * 1000)) + 1;
        if (diffDays >= 1) {
          const tDays = document.createElementNS('http://www.w3.org/2000/svg', 'text');
          tDays.setAttribute('class', 'text-cell');
          tDays.setAttribute('x', `${dayX}`);
          tDays.setAttribute('y', `${Y_ROW_DATE + 15}`);
          tDays.textContent = diffDays.toString();
          svg.appendChild(tDays);
        }

        // 手术后天数计算
        const curDateStr = current.toISOString().split('T')[0];
        let postOpVal = patient.dailyRecords && patient.dailyRecords[curDateStr] ? patient.dailyRecords[curDateStr].postOpDays : undefined;
        
        if (postOpVal === undefined) {
          const surgeryEvents = (patient.vitals || [])
            .filter(v => v.event && v.event.includes('手术于'))
            .map(v => ({
              time: new Date(v.time),
              dateStr: v.time.split(' ')[0],
              event: v.event
            }))
            .sort((a, b) => a.time - b.time);

          if (surgeryEvents.length > 0) {
            let recentSurgIdx = -1;
            for (let i = surgeryEvents.length - 1; i >= 0; i--) {
              const surgDate = new Date(surgeryEvents[i].dateStr);
              if (current >= surgDate) {
                recentSurgIdx = i;
                break;
              }
            }

            if (recentSurgIdx !== -1) {
              const recentSurg = surgeryEvents[recentSurgIdx];
              const surgDate = new Date(recentSurg.dateStr);
              const surgDiffMs = current.getTime() - surgDate.getTime();
              const surgDiffDays = Math.floor(surgDiffMs / (24 * 3600 * 1000));

              if (surgDiffDays <= 14) {
                const romanNumerals = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII', 'XIII', 'XIV'];
                const roman = romanNumerals[surgDiffDays] || surgDiffDays.toString();

                if (recentSurgIdx === 0) {
                  postOpVal = surgDiffDays === 0 ? '手术当日' : roman;
                } else {
                  const surgNumRoman = romanNumerals[recentSurgIdx + 1] || (recentSurgIdx + 1).toString();
                  postOpVal = surgDiffDays === 0 ? `${surgNumRoman} - 0` : `${surgNumRoman} - ${roman}`;
                }
              }
            }
          }
        }

        if (postOpVal) {
          const tSurg = document.createElementNS('http://www.w3.org/2000/svg', 'text');
          tSurg.setAttribute('class', 'text-cell');
          tSurg.setAttribute('x', `${dayX}`);
          tSurg.setAttribute('y', `${Y_ROW_ADMDAY + 15}`);
          tSurg.setAttribute('font-size', '10');
          tSurg.textContent = postOpVal;
          svg.appendChild(tSurg);
        }

        const hoursList = timeAxisType === '4-8-12' 
          ? [4, 8, 12, 16, 20, 24] 
          : [2, 6, 10, 14, 18, 22];
        const redHours = timeAxisType === '4-8-12' ? [4, 24] : [2, 6, 22];

        for (let h = 0; h < 6; h++) {
          const hour = hoursList[h];
          const colX = X_GRID_START + k * DAY_W + h * COL_W + COL_W / 2;

          const tHour = document.createElementNS('http://www.w3.org/2000/svg', 'text');
          tHour.setAttribute('class', 'text-cell');
          tHour.setAttribute('x', `${colX}`);
          tHour.setAttribute('y', `${Y_ROW_SUGDAY + 15}`);
          tHour.setAttribute('font-size', '10');
          tHour.setAttribute('fill', redHours.includes(hour) ? '#ff0000' : '#0000ff');
          tHour.textContent = hour.toString();
          svg.appendChild(tHour);
        }
      }
    };
    fillHeadersData();

    // 6. 生命体征核心曲线绘制
    const drawVitals = () => {
      const startDate = chartStartDate;
      const timeAxisType = patient.config.timeAxisType;
      
      const vitalsList = patient.vitals || [];

      // 辅助插值函数
      const getBoundaryY = (x1, y1, x2, y2, boundaryX) => {
        if (x2 === x1) return y2;
        return y2 + ((y2 - y1) / (x2 - x1)) * (boundaryX - x2);
      };

      // 映射所有时间点的坐标 (包括跨周的记录，以便连线)
      const allMappedVitals = vitalsList.map(v => {
        const vTime = new Date(v.time);
        const diffMs = vTime.getTime() - startDate.getTime();
        const dayIdx = Math.floor(diffMs / (24 * 3600 * 1000));
        
        const hour = vTime.getHours();
        const min = vTime.getMinutes();
        const timeDecimal = hour + min / 60;
        
        let hIdx = 0;
        if (timeAxisType === '4-8-12') {
          const targetHours = [4, 8, 12, 16, 20, 24];
          let minDist = 999;
          targetHours.forEach((th, idx) => {
            let dist = Math.abs(timeDecimal - th);
            if (th === 24) {
              dist = Math.min(dist, Math.abs(timeDecimal - 0));
            }
            if (dist < minDist) {
              minDist = dist;
              hIdx = idx;
            }
          });
        } else {
          const targetHours = [2, 6, 10, 14, 18, 22];
          let minDist = 999;
          targetHours.forEach((th, idx) => {
            const dist = Math.abs(timeDecimal - th);
            if (dist < minDist) {
              minDist = dist;
              hIdx = idx;
            }
          });
        }
        
        const colIdx = dayIdx * 6 + hIdx;
        const x = X_GRID_START + colIdx * COL_W + COL_W / 2;
        
        return Object.assign({}, v, { colIdx, x });
      }).sort((a, b) => new Date(a.time) - new Date(b.time));

      // 过滤出本周测温点
      const mappedVitals = allMappedVitals.filter(v => v.x >= X_GRID_START && v.x <= X_GRID_END);

      // 分别提取所有的温度、脉搏、心率坐标列表 (用于确定跨周连线)
      const allTempPoints = [];
      const allPulsePoints = [];
      const allHeartRatePoints = [];

      allMappedVitals.forEach(v => {
        if (v.temp !== undefined && v.temp !== null) {
          if (v.temp > 42) {
            allTempPoints.push({ x: v.x, y: Y_GRID_TOP, type: 'overheat', raw: v });
          } else if (v.temp < 35) {
            allTempPoints.push({ x: v.x, y: Y_GRID_BOT, type: 'unrise', raw: v });
          } else {
            const y = Y_GRID_BOT - (v.temp - 35) * ROW_H * 5;
            allTempPoints.push({ x: v.x, y, type: v.tempType, raw: v });
          }
        }
        
        if (v.pulse !== undefined && v.pulse !== null) {
          const y = Y_GRID_BOT - (v.pulse - 40) * 3.25;
          allPulsePoints.push({ x: v.x, y, raw: v });
        }

        if (v.heartRate !== undefined && v.heartRate !== null) {
          const y = Y_GRID_BOT - (v.heartRate - 40) * 3.25;
          allHeartRatePoints.push({ x: v.x, y, raw: v });
        }
      });

      // 提取本周内的绘制点
      const tempPoints = allTempPoints.filter(p => p.x >= X_GRID_START && p.x <= X_GRID_END);
      const pulsePoints = allPulsePoints.filter(p => p.x >= X_GRID_START && p.x <= X_GRID_END);
      const heartRatePoints = allHeartRatePoints.filter(p => p.x >= X_GRID_START && p.x <= X_GRID_END);

      // 绘制温度曲线 (分段绘制，遇到不升/超温则断开)
      let currentTempSegment = [];
      tempPoints.forEach(p => {
        if (p.type === 'unrise' || p.type === 'overheat') {
          drawTempSegment(currentTempSegment);
          currentTempSegment = [];
        } else {
          currentTempSegment.push(p);
        }
      });
      drawTempSegment(currentTempSegment);

      function drawTempSegment(points) {
        if (points.length > 0) {
          if (points.length > 1) {
            let pathD = `M ${points[0].x} ${points[0].y}`;
            for (let i = 1; i < points.length; i++) {
              pathD += ` L ${points[i].x} ${points[i].y}`;
            }
            const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
            path.setAttribute('d', pathD);
            path.setAttribute('class', 'line-temp');
            svg.appendChild(path);
          }

          // 跨周左边界虚线连线
          if (points[0] === tempPoints[0]) {
            const firstIdx = allTempPoints.indexOf(points[0]);
            if (firstIdx > 0) {
              const prevPoint = allTempPoints[firstIdx - 1];
              if (prevPoint && prevPoint.type !== 'unrise' && prevPoint.type !== 'overheat') {
                const boundaryY = getBoundaryY(prevPoint.x, prevPoint.y, points[0].x, points[0].y, X_GRID_START);
                const boundaryLine = document.createElementNS('http://www.w3.org/2000/svg', 'line');
                boundaryLine.setAttribute('x1', `${X_GRID_START}`);
                boundaryLine.setAttribute('y1', `${boundaryY}`);
                boundaryLine.setAttribute('x2', `${points[0].x}`);
                boundaryLine.setAttribute('y2', `${points[0].y}`);
                boundaryLine.setAttribute('stroke', '#0000ff');
                boundaryLine.setAttribute('stroke-width', '1.5');
                boundaryLine.setAttribute('stroke-dasharray', '3 3');
                svg.appendChild(boundaryLine);
              }
            }
          }

          // 跨周右边界虚线连线
          const lastPoint = points[points.length - 1];
          if (lastPoint === tempPoints[tempPoints.length - 1]) {
            const lastIdx = allTempPoints.indexOf(lastPoint);
            if (lastIdx !== -1 && lastIdx < allTempPoints.length - 1) {
              const nextPoint = allTempPoints[lastIdx + 1];
              if (nextPoint && nextPoint.type !== 'unrise' && nextPoint.type !== 'overheat') {
                const boundaryY = getBoundaryY(lastPoint.x, lastPoint.y, nextPoint.x, nextPoint.y, X_GRID_END);
                const boundaryLine = document.createElementNS('http://www.w3.org/2000/svg', 'line');
                boundaryLine.setAttribute('x1', `${lastPoint.x}`);
                boundaryLine.setAttribute('y1', `${lastPoint.y}`);
                boundaryLine.setAttribute('x2', `${X_GRID_END}`);
                boundaryLine.setAttribute('y2', `${boundaryY}`);
                boundaryLine.setAttribute('stroke', '#0000ff');
                boundaryLine.setAttribute('stroke-width', '1.5');
                boundaryLine.setAttribute('stroke-dasharray', '3 3');
                svg.appendChild(boundaryLine);
              }
            }
          }
        }
      }

      // 绘制脉搏曲线及跨周虚线连线
      if (pulsePoints.length > 0) {
        if (pulsePoints.length > 1) {
          let pathD = `M ${pulsePoints[0].x} ${pulsePoints[0].y}`;
          for (let i = 1; i < pulsePoints.length; i++) {
            pathD += ` L ${pulsePoints[i].x} ${pulsePoints[i].y}`;
          }
          const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
          path.setAttribute('d', pathD);
          path.setAttribute('class', 'line-pulse');
          svg.appendChild(path);
        }

        // 跨周左边界
        const firstIdx = allPulsePoints.indexOf(pulsePoints[0]);
        if (firstIdx > 0) {
          const prevPoint = allPulsePoints[firstIdx - 1];
          if (prevPoint) {
            const boundaryY = getBoundaryY(prevPoint.x, prevPoint.y, pulsePoints[0].x, pulsePoints[0].y, X_GRID_START);
            const boundaryLine = document.createElementNS('http://www.w3.org/2000/svg', 'line');
            boundaryLine.setAttribute('x1', `${X_GRID_START}`);
            boundaryLine.setAttribute('y1', `${boundaryY}`);
            boundaryLine.setAttribute('x2', `${pulsePoints[0].x}`);
            boundaryLine.setAttribute('y2', `${pulsePoints[0].y}`);
            boundaryLine.setAttribute('stroke', '#ff0000');
            boundaryLine.setAttribute('stroke-width', '1.5');
            boundaryLine.setAttribute('stroke-dasharray', '3 3');
            svg.appendChild(boundaryLine);
          }
        }

        // 跨周右边界
        const lastIdx = allPulsePoints.indexOf(pulsePoints[pulsePoints.length - 1]);
        if (lastIdx !== -1 && lastIdx < allPulsePoints.length - 1) {
          const nextPoint = allPulsePoints[lastIdx + 1];
          if (nextPoint) {
            const boundaryY = getBoundaryY(pulsePoints[pulsePoints.length - 1].x, pulsePoints[pulsePoints.length - 1].y, nextPoint.x, nextPoint.y, X_GRID_END);
            const boundaryLine = document.createElementNS('http://www.w3.org/2000/svg', 'line');
            boundaryLine.setAttribute('x1', `${pulsePoints[pulsePoints.length - 1].x}`);
            boundaryLine.setAttribute('y1', `${pulsePoints[pulsePoints.length - 1].y}`);
            boundaryLine.setAttribute('x2', `${X_GRID_END}`);
            boundaryLine.setAttribute('y2', `${boundaryY}`);
            boundaryLine.setAttribute('stroke', '#ff0000');
            boundaryLine.setAttribute('stroke-width', '1.5');
            boundaryLine.setAttribute('stroke-dasharray', '3 3');
            svg.appendChild(boundaryLine);
          }
        }
      }

      // 绘制心率曲线及跨周虚线连线
      if (heartRatePoints.length > 0) {
        if (heartRatePoints.length > 1) {
          let pathD = `M ${heartRatePoints[0].x} ${heartRatePoints[0].y}`;
          for (let i = 1; i < heartRatePoints.length; i++) {
            pathD += ` L ${heartRatePoints[i].x} ${heartRatePoints[i].y}`;
          }
          const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
          path.setAttribute('d', pathD);
          path.setAttribute('class', 'line-heart-rate');
          svg.appendChild(path);
        }

        // 跨周左边界
        const firstIdx = allHeartRatePoints.indexOf(heartRatePoints[0]);
        if (firstIdx > 0) {
          const prevPoint = allHeartRatePoints[firstIdx - 1];
          if (prevPoint) {
            const boundaryY = getBoundaryY(prevPoint.x, prevPoint.y, heartRatePoints[0].x, heartRatePoints[0].y, X_GRID_START);
            const boundaryLine = document.createElementNS('http://www.w3.org/2000/svg', 'line');
            boundaryLine.setAttribute('x1', `${X_GRID_START}`);
            boundaryLine.setAttribute('y1', `${boundaryY}`);
            boundaryLine.setAttribute('x2', `${heartRatePoints[0].x}`);
            boundaryLine.setAttribute('y2', `${heartRatePoints[0].y}`);
            boundaryLine.setAttribute('stroke', '#ff0000');
            boundaryLine.setAttribute('stroke-width', '1.5');
            boundaryLine.setAttribute('stroke-dasharray', '3 3');
            svg.appendChild(boundaryLine);
          }
        }

        // 跨周右边界
        const lastIdx = allHeartRatePoints.indexOf(heartRatePoints[heartRatePoints.length - 1]);
        if (lastIdx !== -1 && lastIdx < allHeartRatePoints.length - 1) {
          const nextPoint = allHeartRatePoints[lastIdx + 1];
          if (nextPoint) {
            const boundaryY = getBoundaryY(heartRatePoints[heartRatePoints.length - 1].x, heartRatePoints[heartRatePoints.length - 1].y, nextPoint.x, nextPoint.y, X_GRID_END);
            const boundaryLine = document.createElementNS('http://www.w3.org/2000/svg', 'line');
            boundaryLine.setAttribute('x1', `${heartRatePoints[heartRatePoints.length - 1].x}`);
            boundaryLine.setAttribute('y1', `${heartRatePoints[heartRatePoints.length - 1].y}`);
            boundaryLine.setAttribute('x2', `${X_GRID_END}`);
            boundaryLine.setAttribute('y2', `${boundaryY}`);
            boundaryLine.setAttribute('stroke', '#ff0000');
            boundaryLine.setAttribute('stroke-width', '1.5');
            boundaryLine.setAttribute('stroke-dasharray', '3 3');
            svg.appendChild(boundaryLine);
          }
        }
      }

      pulsePoints.forEach(p => {
        const hrPoint = heartRatePoints.find(hp => hp.x === p.x);
        if (hrPoint && Math.abs(hrPoint.y - p.y) > 1) {
          const deficitLine = document.createElementNS('http://www.w3.org/2000/svg', 'line');
          deficitLine.setAttribute('x1', `${p.x}`);
          deficitLine.setAttribute('y1', `${p.y}`);
          deficitLine.setAttribute('x2', `${hrPoint.x}`);
          deficitLine.setAttribute('y2', `${hrPoint.y}`);
          deficitLine.setAttribute('class', 'line-pulse-deficit');
          svg.appendChild(deficitLine);
        }
      });

      tempPoints.forEach(p => {
        if (p.type === 'unrise') {
          const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
          text.setAttribute('x', `${p.x}`);
          text.setAttribute('y', `${Y_GRID_BOT - 52}`);
          text.setAttribute('fill', '#ff0000');
          text.setAttribute('font-size', '10.5');
          text.setAttribute('font-weight', 'bold');
          text.setAttribute('text-anchor', 'middle');
          text.setAttribute('writing-mode', 'vertical-rl');
          text.textContent = '体温不升';
          text.setAttribute('class', 'interactive-point');
          text.setAttribute('data-tooltip', `<strong>患者:</strong> ${patient.patientInfo.name}<br><strong>测量时间:</strong> ${p.raw.time}<br><strong>体温:</strong> 35℃ 以下 (体温不升)`);
          
          // 给回调加 dataset
          text.dataset.type = 'temp';
          text.dataset.time = p.raw.time;
          text.dataset.value = '<35℃';
          
          svg.appendChild(text);
          return;
        }

        if (p.type === 'overheat') {
          const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
          text.setAttribute('x', `${p.x}`);
          text.setAttribute('y', `${Y_GRID_TOP + 4}`);
          text.setAttribute('fill', '#ff0000');
          text.setAttribute('font-size', '10');
          text.setAttribute('font-weight', 'bold');
          text.setAttribute('text-anchor', 'middle');
          text.setAttribute('writing-mode', 'vertical-rl');
          text.textContent = `${p.raw.temp}℃`;
          text.setAttribute('class', 'interactive-point');
          text.setAttribute('data-tooltip', `<strong>患者:</strong> ${patient.patientInfo.name}<br><strong>测量时间:</strong> ${p.raw.time}<br><strong>体温:</strong> ${p.raw.temp}℃ (超温破格)`);
          
          text.dataset.type = 'temp';
          text.dataset.time = p.raw.time;
          text.dataset.value = p.raw.temp;

          svg.appendChild(text);
          return;
        }

        let symbol;
        const typeStr = p.type === 'axillary' ? '腋温' : p.type === 'oral' ? '口温' : '肛温';
        const tooltipText = `<strong>患者:</strong> ${patient.patientInfo.name}<br><strong>测量时间:</strong> ${p.raw.time}<br><strong>体温:</strong> ${p.raw.temp}℃ (${typeStr})`;
        
        if (p.type === 'axillary') {
          symbol = document.createElementNS('http://www.w3.org/2000/svg', 'g');
          symbol.setAttribute('class', 'interactive-point');
          symbol.setAttribute('data-tooltip', tooltipText);
          const l1 = document.createElementNS('http://www.w3.org/2000/svg', 'line');
          l1.setAttribute('x1', `${p.x - 4}`); l1.setAttribute('y1', `${p.y - 4}`);
          l1.setAttribute('x2', `${p.x + 4}`); l1.setAttribute('y2', `${p.y + 4}`);
          l1.setAttribute('stroke', '#0000ff'); l1.setAttribute('stroke-width', '1.5');
          const l2 = document.createElementNS('http://www.w3.org/2000/svg', 'line');
          l2.setAttribute('x1', `${p.x + 4}`); l2.setAttribute('y1', `${p.y - 4}`);
          l2.setAttribute('x2', `${p.x - 4}`); l2.setAttribute('y2', `${p.y + 4}`);
          l2.setAttribute('stroke', '#0000ff'); l2.setAttribute('stroke-width', '1.5');
          symbol.appendChild(l1);
          symbol.appendChild(l2);
        } else if (p.type === 'oral') {
          symbol = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
          symbol.setAttribute('cx', `${p.x}`);
          symbol.setAttribute('cy', `${p.y}`);
          symbol.setAttribute('r', '3');
          symbol.setAttribute('fill', '#0000ff');
          symbol.setAttribute('class', 'interactive-point');
          symbol.setAttribute('data-tooltip', tooltipText);
        } else if (p.type === 'rectal') {
          symbol = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
          symbol.setAttribute('cx', `${p.x}`);
          symbol.setAttribute('cy', `${p.y}`);
          symbol.setAttribute('r', '3.2');
          symbol.setAttribute('fill', 'none');
          symbol.setAttribute('stroke', '#0000ff');
          symbol.setAttribute('stroke-width', '1.5');
          symbol.setAttribute('class', 'interactive-point');
          symbol.setAttribute('data-tooltip', tooltipText);
        }
        
        if (symbol) {
          symbol.dataset.type = 'temp';
          symbol.dataset.time = p.raw.time;
          symbol.dataset.value = p.raw.temp;
          symbol.dataset.tempType = p.type;
          svg.appendChild(symbol);
        }

        if (p.raw.coolingTemp !== undefined && p.raw.coolingTemp !== null) {
          const coolingY = Y_GRID_BOT - (p.raw.coolingTemp - 35) * ROW_H * 5;
          
          const cLine = document.createElementNS('http://www.w3.org/2000/svg', 'line');
          cLine.setAttribute('x1', `${p.x}`);
          cLine.setAttribute('y1', `${p.y}`);
          cLine.setAttribute('x2', `${p.x}`);
          cLine.setAttribute('y2', `${coolingY}`);
          cLine.setAttribute('class', 'line-cooling');
          svg.appendChild(cLine);

          const cCircle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
          cCircle.setAttribute('cx', `${p.x}`);
          cCircle.setAttribute('cy', `${coolingY}`);
          cCircle.setAttribute('r', '3.5');
          cCircle.setAttribute('fill', 'none');
          cCircle.setAttribute('stroke', '#ff0000');
          cCircle.setAttribute('stroke-width', '1.5');
          cCircle.setAttribute('class', 'interactive-point');
          cCircle.setAttribute('data-tooltip', `<strong>患者:</strong> ${patient.patientInfo.name}<br><strong>测量时间:</strong> ${p.raw.time}<br><strong>体温:</strong> 物理降温后复测 ${p.raw.coolingTemp}℃`);
          
          cCircle.dataset.type = 'coolingTemp';
          cCircle.dataset.time = p.raw.time;
          cCircle.dataset.value = p.raw.coolingTemp;

          svg.appendChild(cCircle);
        }
      });

      pulsePoints.forEach(p => {
        const tempPoint = tempPoints.find(tp => tp.x === p.x && tp.type !== 'unrise');
        const isOverlap = tempPoint && Math.abs(tempPoint.y - p.y) < 3.5;
        const tooltipText = `<strong>患者:</strong> ${patient.patientInfo.name}<br><strong>测量时间:</strong> ${p.raw.time}<br><strong>脉搏:</strong> ${p.raw.pulse} 次/分${isOverlap ? '<br><span style="color:#60a5fa">(与体温重合)</span>' : ''}`;

        let circle;
        if (isOverlap) {
          circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
          circle.setAttribute('cx', `${p.x}`);
          circle.setAttribute('cy', `${tempPoint.y}`);
          circle.setAttribute('r', '5.5');
          circle.setAttribute('fill', 'none');
          circle.setAttribute('stroke', '#ff0000');
          circle.setAttribute('stroke-width', '1.5');
          circle.setAttribute('class', 'interactive-point');
          circle.setAttribute('data-tooltip', tooltipText);
        } else {
          circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
          circle.setAttribute('cx', `${p.x}`);
          circle.setAttribute('cy', `${p.y}`);
          circle.setAttribute('r', '3.2');
          circle.setAttribute('fill', '#ff0000');
          circle.setAttribute('class', 'interactive-point');
          circle.setAttribute('data-tooltip', tooltipText);
        }
        
        if (circle) {
          circle.dataset.type = 'pulse';
          circle.dataset.time = p.raw.time;
          circle.dataset.value = p.raw.pulse;
          svg.appendChild(circle);
        }
      });

      heartRatePoints.forEach(p => {
        const pulsePoint = pulsePoints.find(pp => pp.x === p.x);
        const isOverlap = pulsePoint && Math.abs(pulsePoint.y - p.y) < 3.5;
        const tooltipText = `<strong>患者:</strong> ${patient.patientInfo.name}<br><strong>测量时间:</strong> ${p.raw.time}<br><strong>心率:</strong> ${p.raw.heartRate} 次/分<br><span style="color:#f87171">(与脉搏短绌：心率 > 脉率)</span>`;

        if (!isOverlap) {
          const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
          circle.setAttribute('cx', `${p.x}`);
          circle.setAttribute('cy', `${p.y}`);
          circle.setAttribute('r', '3.5');
          circle.setAttribute('fill', 'none');
          circle.setAttribute('stroke', '#ff0000');
          circle.setAttribute('stroke-width', '1.5');
          circle.setAttribute('class', 'interactive-point');
          circle.setAttribute('data-tooltip', tooltipText);
          
          circle.dataset.type = 'heartRate';
          circle.dataset.time = p.raw.time;
          circle.dataset.value = p.raw.heartRate;

          svg.appendChild(circle);
        }
      });

      // 提取包含事件的体征并按时间排序
      const eventVitals = mappedVitals.filter(v => v.event).sort((a, b) => new Date(a.time) - new Date(b.time));
      
      // 特殊事件文字排版冲突避让算法 (左右微调)
      const allocatedEventXs = [];
      eventVitals.forEach(v => {
        let targetX = v.x;
        let conflict = true;
        
        // 尝试向右平移避让
        while (conflict) {
          conflict = false;
          for (const existingX of allocatedEventXs) {
            if (Math.abs(targetX - existingX) < 14) {
              targetX = existingX + 14;
              conflict = true;
              break;
            }
          }
        }
        
        // 如果平移超出右边缘，则尝试向左平移避让
        if (targetX > X_GRID_END - 5) {
          targetX = v.x;
          conflict = true;
          while (conflict) {
            conflict = false;
            for (const existingX of allocatedEventXs) {
              if (Math.abs(targetX - existingX) < 14) {
                targetX = existingX - 14;
                conflict = true;
                break;
              }
            }
          }
        }
        
        allocatedEventXs.push(targetX);
        v.adjustedX = targetX;
      });

      // 绘制特殊事件 (使用避让后的 x 坐标)
      eventVitals.forEach(v => {
        const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        text.setAttribute('class', 'text-event interactive-point');
        text.setAttribute('x', `${v.adjustedX}`);
        text.setAttribute('y', `${Y_GRID_TOP + 12}`);
        text.textContent = v.event;
        text.setAttribute('data-tooltip', `<strong>患者:</strong> ${escapeTooltipHtml(patient.patientInfo.name)}<br><strong>发生时间:</strong> ${escapeTooltipHtml(v.time)}<br><strong>事件内容:</strong> <span style="color:#f87171;font-weight:bold;">${escapeTooltipHtml(v.event)}</span>`);
        
        text.dataset.type = 'event';
        text.dataset.time = v.time;
        text.dataset.value = v.event;

        svg.appendChild(text);
      });

      mappedVitals.forEach(v => {
        if (v.respiration !== undefined && v.respiration !== null) {
          const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
          text.setAttribute('x', `${v.x}`);
          text.setAttribute('y', `${Y_GRID_BOT + 18}`);
          text.setAttribute('font-size', '10.5');
          text.setAttribute('text-anchor', 'middle');
          text.setAttribute('dominant-baseline', 'middle');
          
          const respStr = v.respiration.toString().toUpperCase();
          const isA = respStr.includes('A');
          
          text.setAttribute('data-tooltip', `<strong>患者:</strong> ${patient.patientInfo.name}<br><strong>测量时间:</strong> ${v.time}<br><strong>呼吸:</strong> ${isA ? '使用呼吸机辅助 (A)' : `${v.respiration} 次/分`}`);
          
          text.dataset.type = 'respiration';
          text.dataset.time = v.time;
          text.dataset.value = v.respiration;

          if (isA) {
            text.setAttribute('fill', '#ff0000');
            text.setAttribute('font-weight', 'bold');
            text.textContent = 'A';
            text.setAttribute('class', 'interactive-point');
          } else {
            text.setAttribute('class', 'text-cell interactive-point');
            text.textContent = respStr;
          }
          svg.appendChild(text);
        }
      });
    };
    drawVitals();

    // 7. 绘制底部定制化数据表格
    const drawBottomTable = () => {
      bottomFields.forEach((field, index) => {
        const y = Y_BOTTOM_START + index * BOTTOM_ROW_H;
        
        if (index > 0) {
          const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
          line.setAttribute('x1', `${X_START}`);
          line.setAttribute('y1', `${y}`);
          line.setAttribute('x2', `${X_GRID_END}`);
          line.setAttribute('y2', `${y}`);
          line.setAttribute('class', 'grid-line-thin');
          svg.appendChild(line);
        }

        const label = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        label.setAttribute('class', 'text-axis-label');
        label.setAttribute('x', `${X_START + LABEL_COL_W / 2}`);
        label.setAttribute('y', `${y + BOTTOM_ROW_H / 2 + 4}`);
        label.setAttribute('text-anchor', 'middle');
        label.setAttribute('font-weight', 'bold');
        label.setAttribute('font-size', field.name.length > 8 ? '9.5' : '10.5');
        label.textContent = field.name;
        svg.appendChild(label);

        const startDate = chartStartDate;
        for (let k = 0; k < 7; k++) {
          const current = new Date(startDate.getTime() + k * 24 * 3600 * 1000);
          const curDateStr = current.toISOString().split('T')[0];
          
          const dayRecord = patient.dailyRecords ? patient.dailyRecords[curDateStr] : undefined;
          const val = dayRecord ? dayRecord[field.id] : undefined;

          if (val !== undefined && val !== null && val !== '') {
            const cellX = X_GRID_START + k * DAY_W + DAY_W / 2;
            
            if (field.type === 'bp' && val.includes('|')) {
              const bpParts = val.split('|');
              
              const bp1 = document.createElementNS('http://www.w3.org/2000/svg', 'text');
              bp1.setAttribute('class', 'text-cell');
              bp1.setAttribute('x', `${cellX}`);
              bp1.setAttribute('y', `${y + 9}`);
              bp1.setAttribute('font-size', '9.5');
              bp1.textContent = bpParts[0];
              svg.appendChild(bp1);

              const bp2 = document.createElementNS('http://www.w3.org/2000/svg', 'text');
              bp2.setAttribute('class', 'text-cell');
              bp2.setAttribute('x', `${cellX}`);
              bp2.setAttribute('y', `${y + 19}`);
              bp2.setAttribute('font-size', '9.5');
              bp2.textContent = bpParts[1];
              svg.appendChild(bp2);
            } else {
              const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
              text.setAttribute('class', 'text-cell');
              text.setAttribute('x', `${cellX}`);
              text.setAttribute('y', `${y + BOTTOM_ROW_H / 2 + 2}`);
              text.setAttribute('font-size', '10.5');
              text.textContent = val.toString();
              svg.appendChild(text);
            }
          }
        }
      });

      const tableEndY = Y_BOTTOM_START + bottomFields.length * BOTTOM_ROW_H;
      const endLine = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      endLine.setAttribute('x1', `${X_START}`);
      endLine.setAttribute('y1', `${tableEndY}`);
      endLine.setAttribute('x2', `${X_GRID_END}`);
      endLine.setAttribute('y2', `${tableEndY}`);
      endLine.setAttribute('class', 'grid-line-thick');
      svg.appendChild(endLine);

      const columnsX = [X_START, X_GRID_START];
      for (let k = 1; k <= 7; k++) {
        columnsX.push(X_GRID_START + k * DAY_W);
      }
      columnsX.forEach((x, index) => {
        const vLine = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        vLine.setAttribute('x1', `${x}`);
        vLine.setAttribute('y1', `${Y_BOTTOM_START}`);
        vLine.setAttribute('x2', `${x}`);
        vLine.setAttribute('y2', `${tableEndY}`);
        vLine.setAttribute('class', index === 0 || index === columnsX.length - 1 ? 'axis-line' : 'grid-line-thin');
        svg.appendChild(vLine);
      });
    };
    drawBottomTable();

    // 8. 绘制页脚
    const drawFooter = () => {
      const tableEndY = Y_BOTTOM_START + bottomFields.length * BOTTOM_ROW_H;
      const footerY = tableEndY + 35;

      const startDate = chartStartDate;
      const admissionDate = new Date(patient.patientInfo.admissionDate);
      const diffMs = startDate.getTime() - admissionDate.getTime();
      const weekNum = Math.floor(diffMs / (7 * 24 * 3600 * 1000)) + 1;

      const textWeek = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      textWeek.setAttribute('class', 'text-info');
      textWeek.setAttribute('x', `${X_START}`);
      textWeek.setAttribute('y', `${footerY}`);
      textWeek.textContent = `第 ${weekNum >= 1 ? weekNum : 1} 周`;
      svg.appendChild(textWeek);

      const textPrintTime = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      textPrintTime.setAttribute('class', 'text-info');
      textPrintTime.setAttribute('x', `${SVG_W / 2}`);
      textPrintTime.setAttribute('y', `${footerY}`);
      textPrintTime.setAttribute('text-anchor', 'middle');
      textPrintTime.textContent = `打印日期: ${new Date().toLocaleDateString()}`;
      svg.appendChild(textPrintTime);

      const textPage = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      textPage.setAttribute('class', 'text-info');
      textPage.setAttribute('x', `${X_GRID_END}`);
      textPage.setAttribute('y', `${footerY}`);
      textPage.setAttribute('text-anchor', 'end');
      textPage.textContent = `住院号: ${patient.patientInfo.admissionNo || '--'}`;
      svg.appendChild(textPage);
    };
    drawFooter();

    return svg;
  }

  /**
   * 获取当前渲染图表的元数据信息
   * @returns {Object} 包含当前周的起止日期、患者标识及数据点统计等
   */
  getChartMetadata() {
    if (!this.patient) {
      return null;
    }

    const curWeek = this.patient.config.currentWeek || 1;
    const baseStartDateStr = this.patient.config.startDate || this.patient.patientInfo.admissionDate || new Date().toISOString().split('T')[0];
    const baseStartDate = new Date(baseStartDateStr);
    const chartStartDate = new Date(baseStartDate.getTime() + (curWeek - 1) * 7 * 24 * 3600 * 1000);
    const chartEndDate = new Date(chartStartDate.getTime() + 6 * 24 * 3600 * 1000 + 23 * 3600 * 1000 + 59 * 60000 + 59000); // 包含最后一天 23:59:59

    const startDateStr = chartStartDate.toISOString().split('T')[0];
    const endDateStr = chartEndDate.toISOString().split('T')[0];

    const vitalsList = this.patient.vitals || [];
    const weekVitals = vitalsList.filter(v => {
      const vTime = new Date(v.time);
      return vTime >= chartStartDate && vTime <= chartEndDate;
    });

    const stats = {
      tempCount: weekVitals.filter(v => v.temp !== undefined && v.temp !== null).length,
      pulseCount: weekVitals.filter(v => v.pulse !== undefined && v.pulse !== null).length,
      respCount: weekVitals.filter(v => v.respiration !== undefined && v.respiration !== null).length,
      eventCount: weekVitals.filter(v => v.event).length,
      heartRateCount: weekVitals.filter(v => v.heartRate !== undefined && v.heartRate !== null).length
    };

    return {
      patientId: this.patient.patientInfo.patientId || null,
      admissionNo: this.patient.patientInfo.admissionNo || null,
      name: this.patient.patientInfo.name || '',
      currentWeek: curWeek,
      startDate: startDateStr,
      endDate: endDateStr,
      dataPointsCount: stats
    };
  }

  /**
   * 获取当前图表 SVG 的完整 XML 字符串
   * @returns {string} SVG 字符串
   */
  getSVGString() {
    const svgEl = this.paperSheet.querySelector('svg');
    if (!svgEl) return '';
    
    // 克隆一个 SVG，避免修改当前 DOM
    const clone = svgEl.cloneNode(true);
    
    // 设置 xmlns 命名空间保证单文件规范
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    
    // 把当前 wrapper 上的 CSS 自定义主题变量以及相关样式注入到 clone 内部 style 中，确保脱离宿主后依然能够完美渲染
    const theme = this.options.theme;
    const stylesStr = `
      :root, svg {
        --temp-chart-primary: ${theme.primaryColor};
        --temp-chart-danger: ${theme.dangerColor};
        --temp-chart-text: ${theme.textColor};
        --temp-chart-grid-thin: ${theme.gridLineThinColor};
        --temp-chart-grid-thick: ${theme.gridLineThickColor};
        --temp-chart-grid-day: ${theme.gridLineDayColor};
        --temp-chart-temp-color: ${theme.tempColor};
        --temp-chart-pulse-color: ${theme.pulseColor};
      }
    `;
    const styleEl = clone.querySelector('style');
    if (styleEl) {
      styleEl.textContent = stylesStr + '\n' + styleEl.textContent;
    }
    
    const serializer = new XMLSerializer();
    return serializer.serializeToString(clone);
  }

  /**
   * 导出 SVG 文件到本地
   * @param {string} filename 导出文件名，默认为 "clinical-temp-chart.svg"
   */
  exportSVG(filename = 'clinical-temp-chart.svg') {
    const svgStr = this.getSVGString();
    if (!svgStr) return;
    
    const blob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  /**
   * 导出高清归档 PNG 图片
   * @param {string} filename 导出文件名，默认为 "clinical-temp-chart.png"，若传入空值则仅返回 dataURL 不触发下载
   * @returns {Promise<string>} 返回 PNG 格式的 base64 dataURL
   */
  exportPNG(filename = 'clinical-temp-chart.png') {
    return new Promise((resolve, reject) => {
      const svgStr = this.getSVGString();
      if (!svgStr) {
        reject(new Error('未找到体温单 SVG'));
        return;
      }
      
      const img = new Image();
      const blob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          // A4 规格双倍率抗锯齿放大，确保临床归档图像清晰细腻
          const scale = 2;
          const width = 794;
          const height = 1123;
          
          canvas.width = width * scale;
          canvas.height = height * scale;
          
          const ctx = canvas.getContext('2d');
          ctx.scale(scale, scale);
          
          // 底色填充白色，避免透明通道导致归档背景黑色
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, width, height);
          
          ctx.drawImage(img, 0, 0, width, height);
          
          const dataUrl = canvas.toDataURL('image/png');
          
          if (filename) {
            const link = document.createElement('a');
            link.href = dataUrl;
            link.download = filename;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
          }
          
          URL.revokeObjectURL(url);
          resolve(dataUrl);
        } catch (err) {
          URL.revokeObjectURL(url);
          reject(err);
        }
      };
      
      img.onerror = (err) => {
        URL.revokeObjectURL(url);
        reject(new Error('图片加载 SVG 失败: ' + err.message));
      };
      
      img.src = url;
    });
  }

  /**
   * 静态数据强校验方法
   * 校验三方传入的数据结构和数值是否符合体温单渲染及医疗规范
   * @param {Object} data 待校验的患者体温单完整 JSON 数据
   * @returns {Object} { isValid: boolean, errors: string[], warnings: string[] }
   */
  static validatePatientData(data) {
    const errors = [];
    const warnings = [];

    if (!data) {
      errors.push('患者数据对象不能为空');
      return { isValid: false, errors, warnings };
    }

    // 1. 校验 patientInfo
    if (!data.patientInfo) {
      errors.push('缺少 patientInfo 患者基本信息字段');
    } else {
      const info = data.patientInfo;
      if (!info.name || typeof info.name !== 'string' || info.name.trim() === '') {
        errors.push('patientInfo.name (姓名) 不能为空且必须为字符串');
      }
      if (!info.admissionNo || typeof info.admissionNo !== 'string' || info.admissionNo.trim() === '') {
        errors.push('patientInfo.admissionNo (住院号) 不能为空且必须为字符串');
      }
      if (!info.admissionDate) {
        errors.push('patientInfo.admissionDate (入院日期) 不能为空');
      } else {
        const admissionTime = Date.parse(info.admissionDate);
        if (isNaN(admissionTime)) {
          errors.push(`patientInfo.admissionDate (${info.admissionDate}) 无法解析为有效日期`);
        }
      }
      if (!info.bedNo) {
        warnings.push('patientInfo.bedNo (床号) 未提供');
      }
      if (!info.department) {
        warnings.push('patientInfo.department (科室) 未提供');
      }
    }

    // 2. 校验 config
    if (data.config) {
      const conf = data.config;
      if (conf.startDate) {
        if (isNaN(Date.parse(conf.startDate))) {
          errors.push(`config.startDate (${conf.startDate}) 无法解析为有效日期`);
        }
      }
      if (conf.timeAxisType && !['4-8-12', '2-6-10'].includes(conf.timeAxisType)) {
        errors.push(`config.timeAxisType (${conf.timeAxisType}) 值无效，仅支持 '4-8-12' 或 '2-6-10'`);
      }
    }

    // 3. 校验 vitals (生命体征数据点列表)
    if (data.vitals) {
      if (!Array.isArray(data.vitals)) {
        errors.push('vitals 字段必须为数组');
      } else {
        data.vitals.forEach((v, index) => {
          const prefix = `vitals[${index}]`;
          if (!v.time) {
            errors.push(`${prefix} 缺少测量时间 (time) 字段`);
          } else if (isNaN(Date.parse(v.time))) {
            errors.push(`${prefix}.time (${v.time}) 无法解析为有效日期`);
          }

          // 校验体温
          if (v.temp !== undefined && v.temp !== null) {
            const temp = Number(v.temp);
            if (isNaN(temp)) {
              errors.push(`${prefix}.temp (${v.temp}) 必须为数字`);
            } else if (temp < 33 || temp > 43) {
              warnings.push(`${prefix}.temp (${v.temp}℃) 超出临床常见体温范围 (33-43℃)，请确认是否为异常值或超温破格`);
            }
            if (v.tempType && !['axillary', 'oral', 'rectal'].includes(v.tempType)) {
              errors.push(`${prefix}.tempType (${v.tempType}) 值无效，仅支持 'axillary' (腋温)、'oral' (口温) 或 'rectal' (肛温)`);
            }
          }

          // 校验物理降温后体温
          if (v.coolingTemp !== undefined && v.coolingTemp !== null) {
            const cooling = Number(v.coolingTemp);
            if (isNaN(cooling)) {
              errors.push(`${prefix}.coolingTemp (${v.coolingTemp}) 必须为数字`);
            } else if (cooling < 33 || cooling > 43) {
              warnings.push(`${prefix}.coolingTemp (${v.coolingTemp}℃) 超出临床常见体温范围 (33-43℃)`);
            }
            if (v.temp === undefined || v.temp === null) {
              errors.push(`${prefix} 提供了物理降温后体温 (coolingTemp)，但缺少降温前体温 (temp)`);
            }
          }

          // 校验脉搏
          if (v.pulse !== undefined && v.pulse !== null) {
            const pulse = Number(v.pulse);
            if (isNaN(pulse)) {
              errors.push(`${prefix}.pulse (${v.pulse}) 必须为数字`);
            } else if (pulse < 20 || pulse > 300) {
              warnings.push(`${prefix}.pulse (${v.pulse} 次/分) 超出临床常见脉搏范围 (20-300)`);
            }
          }

          // 校验心率
          if (v.heartRate !== undefined && v.heartRate !== null) {
            const hr = Number(v.heartRate);
            if (isNaN(hr)) {
              errors.push(`${prefix}.heartRate (${v.heartRate}) 必须为数字`);
            } else if (hr < 20 || hr > 300) {
              warnings.push(`${prefix}.heartRate (${v.heartRate} 次/分) 超出临床常见心率范围 (20-300)`);
            }
            if (v.pulse !== undefined && v.pulse !== null && hr < v.pulse) {
              errors.push(`${prefix} 心率 (${hr}) 小于脉搏 (${v.pulse})，不符合脉搏短绌 (心率应 >= 脉率) 的生理规律`);
            }
          }

          // 校验呼吸
          if (v.respiration !== undefined && v.respiration !== null) {
            const respStr = v.respiration.toString().trim().toUpperCase();
            if (respStr !== 'A') {
              const resp = Number(respStr);
              if (isNaN(resp)) {
                errors.push(`${prefix}.respiration (${v.respiration}) 必须为数字或 'A' (使用呼吸机)`);
              } else if (resp < 4 || resp > 100) {
                warnings.push(`${prefix}.respiration (${v.respiration} 次/分) 超出临床常见呼吸频率范围 (4-100)`);
              }
            }
          }

          // 校验特殊事件
          if (v.event && typeof v.event !== 'string') {
            errors.push(`${prefix}.event 必须为字符串`);
          }
        });
      }
    }

    // 4. 校验 dailyRecords (每日健康状况及出入量等)
    if (data.dailyRecords) {
      if (typeof data.dailyRecords !== 'object' || Array.isArray(data.dailyRecords)) {
        errors.push('dailyRecords 字段必须为键值对对象 (以 YYYY-MM-DD 为键)');
      } else {
        Object.keys(data.dailyRecords).forEach(dateStr => {
          if (isNaN(Date.parse(dateStr))) {
            errors.push(`dailyRecords 的键名 (${dateStr}) 无法解析为有效日期`);
          }
          const rec = data.dailyRecords[dateStr];
          if (rec.postOpDays !== undefined && rec.postOpDays !== null && typeof rec.postOpDays !== 'string' && typeof rec.postOpDays !== 'number') {
            errors.push(`dailyRecords['${dateStr}'].postOpDays 必须为字符串或数字`);
          }
        });
      }
    }

    return {
      isValid: errors.length === 0,
      errors,
      warnings
    };
  }
}

// 暴露给全局并支持 ES Module 导入
if (typeof window !== 'undefined') {
  window.ClinicalTempChart = ClinicalTempChart;
}
export default ClinicalTempChart;

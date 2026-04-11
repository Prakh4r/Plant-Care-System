import { useEffect, useMemo, useRef, useState } from 'react';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import jsPDF from 'jspdf';
import html2canvas from 'html2canvas';

const SOIL_TYPES = {
  sandy: { label: 'Sandy', decay: 1.35, absorb: 1.25, fieldCapacity: 14, wiltingPoint: 6 },
  clay: { label: 'Clay', decay: 0.7, absorb: 0.8, fieldCapacity: 40, wiltingPoint: 25 },
  loamy: { label: 'Loamy', decay: 1.0, absorb: 1.0, fieldCapacity: 27, wiltingPoint: 13 },
};

const PLANT_TYPES = {
  cactus: {
    label: 'Cactus',
    waterNeed: 'Very Low',
    appearance: 'Spiny succulent silhouette',
    evapFactor: 0.65,
    absorbFactor: 0.55,
    hysteresis: 8,
  },
  houseplant: {
    label: 'House Plant',
    waterNeed: 'Medium',
    appearance: 'Broad indoor leaves',
    evapFactor: 1,
    absorbFactor: 1,
    hysteresis: 12,
  },
  basil: {
    label: 'Basil',
    waterNeed: 'High',
    appearance: 'Clustered herb leaves',
    evapFactor: 1.25,
    absorbFactor: 1.2,
    hysteresis: 10,
  },
  fern: {
    label: 'Fern',
    waterNeed: 'High',
    appearance: 'Curved feather-like fronds',
    evapFactor: 1.18,
    absorbFactor: 1.15,
    hysteresis: 10,
  },
  rose: {
    label: 'Rose',
    waterNeed: 'Medium',
    appearance: 'Blooming flower head with petals',
    evapFactor: 1.08,
    absorbFactor: 1.1,
    hysteresis: 11,
  },
};

const SOIL_PLANT_MOISTURE_TARGETS = {
  sandy: {
    cactus: { idealMin: 16, idealMax: 28, recommendedThreshold: 15 },
    houseplant: { idealMin: 24, idealMax: 42, recommendedThreshold: 23 },
    basil: { idealMin: 30, idealMax: 50, recommendedThreshold: 29 },
    fern: { idealMin: 34, idealMax: 54, recommendedThreshold: 33 },
    rose: { idealMin: 28, idealMax: 46, recommendedThreshold: 27 },
  },
  loamy: {
    cactus: { idealMin: 20, idealMax: 32, recommendedThreshold: 19 },
    houseplant: { idealMin: 32, idealMax: 55, recommendedThreshold: 31 },
    basil: { idealMin: 40, idealMax: 65, recommendedThreshold: 39 },
    fern: { idealMin: 45, idealMax: 70, recommendedThreshold: 44 },
    rose: { idealMin: 36, idealMax: 60, recommendedThreshold: 35 },
  },
  clay: {
    cactus: { idealMin: 24, idealMax: 36, recommendedThreshold: 23 },
    houseplant: { idealMin: 38, idealMax: 63, recommendedThreshold: 37 },
    basil: { idealMin: 46, idealMax: 72, recommendedThreshold: 45 },
    fern: { idealMin: 52, idealMax: 76, recommendedThreshold: 51 },
    rose: { idealMin: 43, idealMax: 68, recommendedThreshold: 42 },
  },
};

const MOISTURE_DATASET_SOURCE = 'USDA NRCS texture retention + FAO-56 depletion factor mapping';
const DEFAULT_SOIL_TYPE = 'loamy';
const DEFAULT_PLANT_TYPE = 'houseplant';

const statusFromMoisture = (value, plantProfile) => {
  if (value >= plantProfile.idealMin && value <= plantProfile.idealMax) return { label: 'Healthy', tone: 'good' };
  if (value < plantProfile.idealMin - 10) return { label: 'Dry', tone: 'danger' };
  if (value < plantProfile.idealMin) return { label: 'Moderate', tone: 'warn' };
  if (value > plantProfile.idealMax + 12) return { label: 'Overwatered', tone: 'warn' };
  if (value > plantProfile.idealMax) return { label: 'Wet', tone: 'warn' };
  return { label: 'Dry', tone: 'danger' };
};

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

const formatHourLabel = (hourValue) => {
  const normalized = ((hourValue % 24) + 24) % 24;
  const hour = Math.floor(normalized);
  const minute = Math.floor((normalized - hour) * 60);
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
};

function App() {
  const [isRunning, setIsRunning] = useState(true);
  const [moisture, setMoisture] = useState(62);
  const [threshold, setThreshold] = useState(
    () => SOIL_PLANT_MOISTURE_TARGETS[DEFAULT_SOIL_TYPE][DEFAULT_PLANT_TYPE].recommendedThreshold
  );
  const [soilType, setSoilType] = useState(DEFAULT_SOIL_TYPE);
  const [plantType, setPlantType] = useState(DEFAULT_PLANT_TYPE);
  const [temp, setTemp] = useState(28);
  const [humidity, setHumidity] = useState(56);
  const [manualPump, setManualPump] = useState('auto');
  const [isPumpOn, setIsPumpOn] = useState(false);
  const [isNight, setIsNight] = useState(false);
  const [autoCycle, setAutoCycle] = useState(true);
  const [clockHour, setClockHour] = useState(9);
  const [isGeneratingReport, setIsGeneratingReport] = useState(false);
  const [lastReportGeneratedAt, setLastReportGeneratedAt] = useState('Not generated yet');
  const [logs, setLogs] = useState([
    {
      id: 1,
      text: 'System initialized. Arduino controller is in AUTO mode.',
      level: 'info',
      at: new Date().toLocaleTimeString(),
    },
  ]);
  const [history, setHistory] = useState(() => [{ tick: 0, moisture: 62 }]);

  const tickRef = useRef(0);
  const logIdRef = useRef(1);
  const audioContextRef = useRef(null);
  const sceneRef = useRef(null);

  const selectedPlant = useMemo(() => PLANT_TYPES[plantType], [plantType]);
  const selectedTargets = useMemo(() => SOIL_PLANT_MOISTURE_TARGETS[soilType][plantType], [soilType, plantType]);
  const plantStatus = useMemo(() => statusFromMoisture(moisture, selectedTargets), [moisture, selectedTargets]);

  const addLog = (text, level = 'info') => {
    logIdRef.current += 1;
    setLogs((prev) => {
      const next = [{ id: logIdRef.current, text, level, at: new Date().toLocaleTimeString() }, ...prev];
      return next.slice(0, 10);
    });
  };

  const playPumpBeep = () => {
    try {
      if (!audioContextRef.current) {
        audioContextRef.current = new AudioContext();
      }
      const ctx = audioContextRef.current;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'triangle';
      osc.frequency.value = 220;
      gain.gain.value = 0.04;

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start();
      osc.stop(ctx.currentTime + 0.12);
    } catch {
      // Audio may be blocked until user interaction. Silent fallback is fine.
    }
  };

  useEffect(() => {
    addLog(`Soil set to ${SOIL_TYPES[soilType].label}.`, 'info');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [soilType]);

  useEffect(() => {
    const preset = SOIL_PLANT_MOISTURE_TARGETS[soilType][plantType];
    setThreshold(preset.recommendedThreshold);
    addLog(
      `${PLANT_TYPES[plantType].label} + ${SOIL_TYPES[soilType].label} moisture profile loaded from dataset. Recommended threshold ${preset.recommendedThreshold}% applied.`,
      'info'
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plantType, soilType]);

  useEffect(() => {
    if (!isRunning) return undefined;

    const timer = setInterval(() => {
      tickRef.current += 1;

      if (autoCycle) {
        const nextHour = (clockHour + 0.35) % 24;
        setClockHour(nextHour);
        const nowNight = nextHour >= 19 || nextHour <= 5;
        setIsNight(nowNight);
      }

      const soil = SOIL_TYPES[soilType];
      const plant = PLANT_TYPES[plantType];
      const tempFactor = 1 + (temp - 25) * 0.03;
      const humidityFactor = 1 + (50 - humidity) * 0.015;
      const dayFactor = isNight ? 0.75 : 1.1;

      let nextMoisture = moisture;
      const evaporation = 0.9 * soil.decay * plant.evapFactor * tempFactor * humidityFactor * dayFactor;

      let desiredPump = isPumpOn;
      const effectiveThreshold = isNight ? threshold - 8 : threshold;
      const offThreshold = effectiveThreshold + plant.hysteresis;

      if (manualPump === 'on') desiredPump = true;
      if (manualPump === 'off') desiredPump = false;

      if (manualPump === 'auto') {
        if (moisture < effectiveThreshold && !isPumpOn) {
          desiredPump = true;
          addLog(`Pump activated. Moisture ${Math.round(moisture)}% is below threshold ${effectiveThreshold}%.`, 'warn');
          playPumpBeep();
        } else if (moisture > offThreshold && isPumpOn) {
          desiredPump = false;
          addLog(`Pump stopped. Moisture recovered to ${Math.round(moisture)}%.`, 'good');
        }
      }

      if (desiredPump) {
        const fillRate = 2.4 * soil.absorb * plant.absorbFactor * (isNight ? 0.8 : 1);
        nextMoisture += fillRate;
      }

      nextMoisture -= evaporation;
      nextMoisture = clamp(nextMoisture, 0, 100);

      setIsPumpOn(desiredPump);
      setMoisture(nextMoisture);
      setHistory((prev) => {
        const nextPoint = { tick: tickRef.current, moisture: Math.round(nextMoisture) };
        const next = [...prev, nextPoint];
        return next.slice(-40);
      });

      if (tickRef.current % 9 === 0) {
        const modeText = manualPump === 'auto' ? 'AUTO' : `MANUAL ${manualPump.toUpperCase()}`;
        addLog(
          `Controller scan: mode ${modeText}, moisture ${Math.round(nextMoisture)}%, pump ${desiredPump ? 'ON' : 'OFF'}.`,
          'info'
        );
      }
    }, 1000);

    return () => clearInterval(timer);
  }, [
    autoCycle,
    clockHour,
    humidity,
    isNight,
    isPumpOn,
    isRunning,
    manualPump,
    moisture,
    plantType,
    soilType,
    temp,
    threshold,
  ]);

  const dayNightText = isNight ? 'Night' : 'Day';
  const plantTilt = clamp((45 - moisture) / 3, 0, 18);
  const soilDarkness = clamp(100 - moisture, 20, 95);
  const effectiveThreshold = isNight ? threshold - 8 : threshold;
  const controllerDecision = isPumpOn
    ? `Moisture is below ${effectiveThreshold}%, so Arduino keeps pump ON.`
    : `Moisture is at or above ${effectiveThreshold}%, so Arduino keeps pump OFF.`;
  const flowStep = isPumpOn ? 4 : 2;
  const clockLabel = formatHourLabel(clockHour);

  const renderPlantVisual = () => {
    switch (plantType) {
      case 'cactus':
        return (
          <>
            <div className="cactus-body" />
            <div className="cactus-arm cactus-arm-left" />
            <div className="cactus-arm cactus-arm-right" />
            <span className="cactus-spine spine-1" />
            <span className="cactus-spine spine-2" />
            <span className="cactus-spine spine-3" />
            <span className="cactus-spine spine-4" />
            <span className="cactus-spine spine-5" />
          </>
        );
      case 'basil':
        return (
          <>
            <div className="basil-stem" />
            <div className="basil-leaf basil-leaf-1" />
            <div className="basil-leaf basil-leaf-2" />
            <div className="basil-leaf basil-leaf-3" />
            <div className="basil-leaf basil-leaf-4" />
            <div className="basil-leaf basil-leaf-5" />
            <div className="basil-leaf basil-leaf-6" />
          </>
        );
      case 'fern':
        return (
          <>
            <div className="fern-rib" />
            <div className="fern-frond fern-frond-1" />
            <div className="fern-frond fern-frond-2" />
            <div className="fern-frond fern-frond-3" />
            <div className="fern-frond fern-frond-4" />
          </>
        );
      case 'rose':
        return (
          <>
            <div className="rose-stem" />
            <div className="rose-leaf rose-leaf-left" />
            <div className="rose-leaf rose-leaf-right" />
            <div className="rose-petal rose-petal-1" />
            <div className="rose-petal rose-petal-2" />
            <div className="rose-petal rose-petal-3" />
            <div className="rose-petal rose-petal-4" />
            <div className="rose-core" />
          </>
        );
      default:
        return (
          <>
            <div className="house-stem" />
            <div className="house-leaf house-leaf-1" />
            <div className="house-leaf house-leaf-2" />
            <div className="house-leaf house-leaf-3" />
            <div className="house-leaf house-leaf-4" />
          </>
        );
    }
  };

  const build24HourReportData = () => {
    const soil = SOIL_TYPES[soilType];
    const plant = PLANT_TYPES[plantType];
    const moistureTargets = SOIL_PLANT_MOISTURE_TARGETS[soilType][plantType];

    let simMoisture = moisture;
    let simPumpOn = manualPump === 'on' ? true : manualPump === 'off' ? false : isPumpOn;
    let simClock = clockHour;
    let simNight = isNight;

    const hourlyRows = [];
    const eventRows = [];
    const statusHours = {
      Healthy: 0,
      Moderate: 0,
      Dry: 0,
      Wet: 0,
      Overwatered: 0,
    };

    let totalMoisture = 0;
    let minMoisture = 100;
    let maxMoisture = 0;
    let pumpOnTicks = 0;
    let pumpStarts = 0;

    for (let hourIndex = 0; hourIndex < 24; hourIndex += 1) {
      let thresholdForHour = simNight ? threshold - 8 : threshold;

      for (let tick = 0; tick < 3; tick += 1) {
        if (autoCycle) {
          simClock = (simClock + 0.35) % 24;
          simNight = simClock >= 19 || simClock <= 5;
        }

        thresholdForHour = simNight ? threshold - 8 : threshold;
        const offThreshold = thresholdForHour + plant.hysteresis;

        const tempFactor = 1 + (temp - 25) * 0.03;
        const humidityFactor = 1 + (50 - humidity) * 0.015;
        const dayFactor = simNight ? 0.75 : 1.1;
        const evaporation = 0.9 * soil.decay * plant.evapFactor * tempFactor * humidityFactor * dayFactor;

        let desiredPump = simPumpOn;

        if (manualPump === 'on') {
          desiredPump = true;
        } else if (manualPump === 'off') {
          desiredPump = false;
        } else if (simMoisture < thresholdForHour && !simPumpOn) {
          desiredPump = true;
          eventRows.push(
            `${formatHourLabel(simClock)} Pump ON at ${Math.round(simMoisture)}% (below ${Math.round(
              thresholdForHour
            )}%)`
          );
        } else if (simMoisture > offThreshold && simPumpOn) {
          desiredPump = false;
          eventRows.push(
            `${formatHourLabel(simClock)} Pump OFF at ${Math.round(simMoisture)}% (above ${Math.round(
              offThreshold
            )}%)`
          );
        }

        if (desiredPump && !simPumpOn) {
          pumpStarts += 1;
        }

        if (desiredPump) {
          const fillRate = 2.4 * soil.absorb * plant.absorbFactor * (simNight ? 0.8 : 1);
          simMoisture += fillRate;
          pumpOnTicks += 1;
        }

        simMoisture -= evaporation;
        simMoisture = clamp(simMoisture, 0, 100);
        simPumpOn = desiredPump;
      }

      const roundedMoisture = Math.round(simMoisture);
      const statusLabel = statusFromMoisture(roundedMoisture, moistureTargets).label;
      statusHours[statusLabel] = (statusHours[statusLabel] || 0) + 1;

      minMoisture = Math.min(minMoisture, roundedMoisture);
      maxMoisture = Math.max(maxMoisture, roundedMoisture);
      totalMoisture += roundedMoisture;

      hourlyRows.push({
        hour: hourIndex + 1,
        clock: formatHourLabel((clockHour + hourIndex + 1) % 24),
        moisture: roundedMoisture,
        pump: simPumpOn ? 'ON' : 'OFF',
        phase: simNight ? 'Night' : 'Day',
        threshold: Math.round(thresholdForHour),
        status: statusLabel,
      });
    }

    return {
      generatedAt: new Date().toLocaleString(),
      hourlyRows,
      eventRows,
      summary: {
        minMoisture,
        maxMoisture,
        avgMoisture: totalMoisture / 24,
        pumpStarts,
        pumpOnHours: pumpOnTicks / 3,
        statusHours,
      },
      config: {
        plantLabel: selectedPlant.label,
        soilLabel: SOIL_TYPES[soilType].label,
        targetBand: `${moistureTargets.idealMin}% to ${moistureTargets.idealMax}%`,
        initialMoisture: Math.round(moisture),
        threshold,
        dataset: MOISTURE_DATASET_SOURCE,
        manualPump,
        autoCycle,
        startClock: clockLabel,
        temp,
        humidity,
      },
    };
  };

  const downloadReportPdf = async () => {
    if (isGeneratingReport) return;

    setIsGeneratingReport(true);

    try {
      const report = build24HourReportData();
      let sceneImageData = '';
      let logoImageData = '';

      try {
        const logoResponse = await fetch('/assets/favicon.png');
        if (logoResponse.ok) {
          const logoBlob = await logoResponse.blob();
          logoImageData = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () => resolve(reader.result || '');
            reader.onerror = () => reject(new Error('Failed to read logo image.'));
            reader.readAsDataURL(logoBlob);
          });
        }
      } catch {
        logoImageData = '';
      }

      if (sceneRef.current) {
        const sceneCanvas = await html2canvas(sceneRef.current, {
          backgroundColor: '#ffffff',
          scale: 2,
          useCORS: true,
        });
        sceneImageData = sceneCanvas.toDataURL('image/png');
      }

      const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
      const margin = 12;
      const pageWidth = pdf.internal.pageSize.getWidth();
      const pageHeight = pdf.internal.pageSize.getHeight();
      const contentWidth = pageWidth - margin * 2;

      let y = 24;
      let pageNumber = 1;

      const setBodyTextColor = () => {
        pdf.setTextColor(37, 45, 34);
      };

      const drawHeader = () => {
        pdf.setFillColor(33, 48, 39);
        pdf.rect(0, 0, pageWidth, 18, 'F');

        if (logoImageData) {
          pdf.setFillColor(255, 255, 255);
          pdf.rect(margin, 3.5, 10.5, 10.5, 'F');
          pdf.addImage(logoImageData, 'PNG', margin + 1, 4.5, 8.5, 8.5);
        }

        pdf.setTextColor(255, 255, 255);
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(11.8);
        const headerTextX = logoImageData ? margin + 13.5 : margin;
        pdf.text('Automatic Plant Watering System | 24-Hour Report', headerTextX, 7.8);

        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(8.4);
        pdf.text(`Generated: ${report.generatedAt}`, headerTextX, 13.2);
        pdf.text(`${report.config.plantLabel} | ${report.config.soilLabel}`, pageWidth - margin, 13.2, {
          align: 'right',
        });

        setBodyTextColor();
      };

      const drawFooter = () => {
        pdf.setDrawColor(150, 160, 147);
        pdf.line(margin, pageHeight - 10.5, pageWidth - margin, pageHeight - 10.5);

        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(8);
        pdf.setTextColor(90, 98, 88);
        pdf.text('Arduino simulation export', margin, pageHeight - 6.2);
        pdf.text(`Page ${pageNumber}`, pageWidth - margin, pageHeight - 6.2, { align: 'right' });

        setBodyTextColor();
      };

      const nextPage = () => {
        drawFooter();
        pdf.addPage();
        pageNumber += 1;
        drawHeader();
        y = 24;
      };

      const ensureSpace = (heightNeeded = 8) => {
        if (y + heightNeeded > pageHeight - 16) {
          nextPage();
        }
      };

      const drawSectionHeader = (title) => {
        ensureSpace(10);
        pdf.setFillColor(232, 238, 229);
        pdf.rect(margin, y, contentWidth, 8, 'F');
        pdf.setDrawColor(94, 113, 92);
        pdf.rect(margin, y, contentWidth, 8);

        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(11);
        pdf.text(title, margin + 2.4, y + 5.2);
        y += 10;
      };

      const drawCardGrid = (items, columns = 2) => {
        const columnGap = 4;
        const rowGap = 2.2;
        const cardHeight = 15;
        const cardWidth = (contentWidth - columnGap * (columns - 1)) / columns;

        for (let itemIndex = 0; itemIndex < items.length; itemIndex += columns) {
          ensureSpace(cardHeight + rowGap);

          for (let columnIndex = 0; columnIndex < columns; columnIndex += 1) {
            const item = items[itemIndex + columnIndex];
            if (!item) continue;

            const x = margin + columnIndex * (cardWidth + columnGap);

            pdf.setFillColor(249, 247, 241);
            pdf.rect(x, y, cardWidth, cardHeight, 'F');
            pdf.setDrawColor(144, 154, 138);
            pdf.rect(x, y, cardWidth, cardHeight);

            pdf.setFont('helvetica', 'normal');
            pdf.setFontSize(8);
            pdf.setTextColor(92, 102, 90);
            pdf.text(item.label, x + 2, y + 4.6);

            pdf.setFont('helvetica', 'bold');
            pdf.setFontSize(11);
            setBodyTextColor();

            const valueLines = pdf.splitTextToSize(String(item.value), cardWidth - 4);
            pdf.text(valueLines[0] || '-', x + 2, y + 10.8);
          }

          y += cardHeight + rowGap;
        }
      };

      const drawWrappedRow = (text, rowIndex, fontSize = 9) => {
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(fontSize);

        const lines = pdf.splitTextToSize(text, contentWidth - 6);
        const rowHeight = lines.length * 4 + 2.6;

        ensureSpace(rowHeight + 1.3);

        const isEven = rowIndex % 2 === 0;
        pdf.setFillColor(isEven ? 252 : 247, isEven ? 249 : 244, isEven ? 243 : 236);
        pdf.rect(margin, y, contentWidth, rowHeight, 'F');
        pdf.setDrawColor(176, 184, 170);
        pdf.rect(margin, y, contentWidth, rowHeight);

        setBodyTextColor();
        lines.forEach((line, lineIndex) => {
          pdf.text(line, margin + 2, y + 3.8 + lineIndex * 4);
        });

        y += rowHeight + 1.3;
      };

      drawHeader();

      drawSectionHeader('Simulation Configuration');
      drawCardGrid(
        [
          { label: 'Plant profile', value: report.config.plantLabel },
          { label: 'Soil type', value: report.config.soilLabel },
          { label: 'Target band', value: report.config.targetBand },
          { label: 'Initial moisture', value: `${report.config.initialMoisture}%` },
          { label: 'Threshold', value: `${report.config.threshold}%` },
          { label: 'Dataset', value: report.config.dataset },
          { label: 'Temperature', value: `${report.config.temp} deg C` },
          { label: 'Humidity', value: `${report.config.humidity}%` },
          { label: 'Controller mode', value: report.config.manualPump.toUpperCase() },
          { label: 'Auto day-night cycle', value: report.config.autoCycle ? 'Enabled' : 'Disabled' },
          { label: 'Start clock', value: report.config.startClock },
          { label: 'Report window', value: '24 hours' },
        ],
        2
      );

      drawSectionHeader('Live Bench Snapshot');
      if (sceneImageData) {
        const imageHeight = 84;
        ensureSpace(imageHeight + 8);
        pdf.setFillColor(251, 248, 241);
        pdf.rect(margin, y, contentWidth, imageHeight, 'F');
        pdf.setDrawColor(120, 133, 114);
        pdf.rect(margin, y, contentWidth, imageHeight);
        pdf.addImage(sceneImageData, 'PNG', margin + 2, y + 2, contentWidth - 4, imageHeight - 8);

        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(8);
        pdf.setTextColor(92, 102, 90);
        pdf.text('Snapshot from the active simulation scene at report generation time.', margin + 2, y + imageHeight - 2);
        setBodyTextColor();
        y += imageHeight + 2;
      } else {
        drawWrappedRow('Scene snapshot was unavailable at generation time.', 0);
      }

      drawSectionHeader('Controller Logic Used');
      const logicLines = [
        'sensorPct = map(analogRead(A0), dryRaw, wetRaw, 0, 100);',
        'if (nightMode) threshold = baseThreshold - 8;',
        'if (sensorPct < threshold) relayPin = HIGH;',
        'if (sensorPct > threshold + hysteresis) relayPin = LOW;',
        'pumpState = relayPin ? ON : OFF;',
      ];
      ensureSpace(28);
      pdf.setFillColor(246, 244, 238);
      pdf.rect(margin, y, contentWidth, 24, 'F');
      pdf.setDrawColor(124, 138, 118);
      pdf.rect(margin, y, contentWidth, 24);
      pdf.setFont('courier', 'normal');
      pdf.setFontSize(8.7);
      logicLines.forEach((line, index) => {
        pdf.text(line, margin + 2.3, y + 4.8 + index * 4);
      });
      y += 26;

      drawSectionHeader('24-Hour Performance Summary');
      drawCardGrid(
        [
          { label: 'Average moisture', value: `${report.summary.avgMoisture.toFixed(1)}%` },
          { label: 'Minimum moisture', value: `${report.summary.minMoisture}%` },
          { label: 'Maximum moisture', value: `${report.summary.maxMoisture}%` },
          { label: 'Pump starts', value: report.summary.pumpStarts },
          { label: 'Pump active time', value: `${report.summary.pumpOnHours.toFixed(1)} hours` },
          {
            label: 'Status distribution',
            value: `Healthy ${report.summary.statusHours.Healthy}h | Moderate ${report.summary.statusHours.Moderate}h | Dry ${report.summary.statusHours.Dry}h | Wet ${report.summary.statusHours.Wet}h | Overwatered ${report.summary.statusHours.Overwatered}h`,
          },
        ],
        2
      );

      drawSectionHeader('Hourly Timeline (24 Hours)');
      const hourlyColumns = [
        { key: 'hour', label: 'Hr', width: 12, align: 'right' },
        { key: 'clock', label: 'Clock', width: 24 },
        { key: 'moisture', label: 'Moist', width: 24, align: 'right', format: (row) => `${row.moisture}%` },
        { key: 'pump', label: 'Pump', width: 17 },
        { key: 'phase', label: 'Period', width: 22 },
        { key: 'threshold', label: 'Thr', width: 17, align: 'right', format: (row) => `${row.threshold}%` },
        { key: 'status', label: 'Status', width: 70 },
      ];
      const rowHeight = 6;

      const drawHourlyHeader = () => {
        ensureSpace(8);
        pdf.setFillColor(212, 223, 207);
        pdf.rect(margin, y, contentWidth, 7, 'F');
        pdf.setDrawColor(96, 114, 94);
        pdf.rect(margin, y, contentWidth, 7);

        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(8.4);
        setBodyTextColor();

        let x = margin;
        hourlyColumns.forEach((column, index) => {
          pdf.text(column.label, x + 2, y + 4.8);
          x += column.width;
          if (index < hourlyColumns.length - 1) {
            pdf.line(x, y, x, y + 7);
          }
        });

        y += 7;
      };

      const drawHourlyRow = (row, rowIndex) => {
        const isEven = rowIndex % 2 === 0;

        pdf.setFillColor(isEven ? 249 : 242, isEven ? 247 : 238, isEven ? 241 : 229);
        pdf.rect(margin, y, contentWidth, rowHeight, 'F');
        pdf.setDrawColor(180, 188, 174);
        pdf.rect(margin, y, contentWidth, rowHeight);

        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(8.4);
        setBodyTextColor();

        let x = margin;
        hourlyColumns.forEach((column, index) => {
          const rawValue = column.format ? column.format(row) : row[column.key];
          const valueText = String(rawValue);

          if (column.align === 'right') {
            pdf.text(valueText, x + column.width - 1.8, y + 4.1, { align: 'right' });
          } else {
            pdf.text(valueText, x + 2, y + 4.1);
          }

          x += column.width;
          if (index < hourlyColumns.length - 1) {
            pdf.line(x, y, x, y + rowHeight);
          }
        });

        y += rowHeight;
      };

      drawHourlyHeader();
      report.hourlyRows.forEach((row, rowIndex) => {
        if (y + rowHeight > pageHeight - 16) {
          nextPage();
          drawSectionHeader('Hourly Timeline (continued)');
          drawHourlyHeader();
        }
        drawHourlyRow(row, rowIndex);
      });

      drawSectionHeader('Pump Event Trace');
      const eventsToRender =
        report.eventRows.length > 0
          ? report.eventRows
          : ['No automatic pump transition events were detected in this 24-hour run.'];
      eventsToRender.forEach((eventText, index) => {
        drawWrappedRow(`${index + 1}. ${eventText}`, index, 8.9);
      });

      drawSectionHeader('Current Live Log Snapshot');
      logs
        .slice(0, 10)
        .reverse()
        .forEach((entry, index) => {
          drawWrappedRow(`${index + 1}. ${entry.at} | ${entry.text}`, index, 8.6);
        });

      drawFooter();

      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      pdf.save(`plant-simulation-report-${stamp}.pdf`);

      const generatedLabel = new Date().toLocaleString();
      setLastReportGeneratedAt(generatedLabel);
      addLog('24-hour PDF report generated and downloaded.', 'good');
    } catch {
      addLog('Report generation failed. Please try again.', 'danger');
    } finally {
      setIsGeneratingReport(false);
    }
  };

  return (
    <div className="app">
      <header className="masthead">
        <div className="masthead-main">
          <div className="brand-strip">
            <img src="/assets/favicon.png" alt="Plant Care logo" className="brand-logo" />
            <span className="brand-name">Plant Care System</span>
          </div>
          <p className="kicker">Arduino irrigation lab</p>
          <h1>Automatic Plant Watering Control Bench</h1>
          <p className="subtitle">
            Sensor data is sampled every second, compared with a moisture threshold, then routed through relay logic to
            decide whether the pump should run.
          </p>
        </div>

        <aside className="masthead-rail">
          <div className="status-badges">
            <span className={`badge ${isPumpOn ? 'good' : 'neutral'}`}>Pump {isPumpOn ? 'ON' : 'OFF'}</span>
            <span className={`badge ${plantStatus.tone}`}>Plant {plantStatus.label}</span>
            <span className="badge neutral">{selectedPlant.label}</span>
            <span className="badge neutral">{SOIL_TYPES[soilType].label} Soil</span>
          </div>

          <dl className="spec-grid">
            <div>
              <dt>Scan interval</dt>
              <dd>1 sec</dd>
            </div>
            <div>
              <dt>Hysteresis</dt>
              <dd>{selectedPlant.hysteresis}%</dd>
            </div>
            <div>
              <dt>Target band</dt>
              <dd>
                {selectedTargets.idealMin}% to {selectedTargets.idealMax}%
              </dd>
            </div>
            <div>
              <dt>Clock</dt>
              <dd>{clockLabel}</dd>
            </div>
          </dl>
        </aside>
      </header>

      <main className="layout-grid">
        <section className="panel simulation-stage">
          <h2>Bench View</h2>
          <p className="panel-note">
            Full irrigation hardware is shown live: sensor probe reads soil, Arduino decides, relay switches, pump drives
            water into emitters, and moisture response is visible in the pot.
          </p>
          <div ref={sceneRef} className={`scene ${isNight ? 'night' : 'day'}`}>
            <div className="scene-atmosphere" aria-hidden="true" />
            <div className="sun-or-moon" />
            <div className="scene-depth">
              <div className="scene-floor" aria-hidden="true" />
              <div className="hardware-rack">
                <div className="rack-card arduino-board">
                  <p>Arduino Uno</p>
                  <strong>{manualPump === 'auto' ? 'AUTO LOGIC' : `MANUAL ${manualPump.toUpperCase()}`}</strong>
                  <span>Threshold {effectiveThreshold}%</span>
                  <div className="pin-row" aria-hidden="true">
                    <span className="pin data" />
                    <span className="pin relay" />
                    <span className="pin power" />
                  </div>
                </div>

                <div className="rack-card relay-module">
                  <p>Relay Module</p>
                  <strong className={isPumpOn ? 'good' : 'danger'}>{isPumpOn ? 'COIL ENERGIZED' : 'COIL OPEN'}</strong>
                  <span>Pump channel CH1</span>
                </div>

                <div className="rack-card sensor-hub">
                  <p>Moisture Sensor</p>
                  <strong>{Math.round(moisture)}% VWC</strong>
                  <span>{plantStatus.label} zone</span>
                </div>
              </div>

              <div className="signal-network" aria-hidden="true">
                <span className={`wire wire-sensor ${isPumpOn ? 'active' : ''}`} />
                <span className={`wire wire-relay ${isPumpOn ? 'active' : ''}`} />
                <span className={`wire wire-power ${isPumpOn ? 'active' : ''}`} />
              </div>

              <div className="pipe-network">
                <div className={`main-pipe ${isPumpOn ? 'flowing' : ''}`}>
                  <span className="pipe-label">Main Line</span>
                </div>
                <div className={`drop-line ${isPumpOn ? 'flowing' : ''}`}>
                  <span className="pipe-label vertical">Drip Feed</span>
                </div>
                <div className={`soil-emitter ${isPumpOn ? 'flowing' : ''}`} />
                <div className={`drip-column ${isPumpOn ? 'active' : ''}`} />
                <div className="pump-box">
                  <span>Water Pump</span>
                  <strong className={isPumpOn ? 'good' : 'danger'}>{isPumpOn ? 'ACTIVE' : 'IDLE'}</strong>
                  <span>{isPumpOn ? 'Flowing 1.0 L/min' : 'Standby'}</span>
                </div>
              </div>

              <div className="pot-area">
                <div className="sensor-probe" aria-hidden="true">
                  <span className="probe-head" />
                  <span className="probe-rod" />
                  <span className="probe-tip probe-tip-a" />
                  <span className="probe-tip probe-tip-b" />
                </div>
                <div
                  className={`plant plant-${plantType} ${plantStatus.tone}`}
                  style={{ transform: `rotate(${-plantTilt}deg)` }}
                >
                  {renderPlantVisual()}
                </div>
                <div className={`soil-inlet ${isPumpOn ? 'active' : ''}`} aria-hidden="true" />
                <div className="pot">
                  <div
                    className="soil"
                    style={{
                      background: `hsl(28deg 40% ${soilDarkness}%)`,
                    }}
                  />
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="panel control-panel">
          <h2>Knobs And Overrides</h2>
          <p className="panel-note">Adjust the environment and watch the control loop react in real time.</p>

          <label>
            Plant Type
            <select value={plantType} onChange={(e) => setPlantType(e.target.value)}>
              {Object.entries(PLANT_TYPES).map(([key, info]) => (
                <option key={key} value={key}>
                  {info.label} ({info.waterNeed} water)
                </option>
              ))}
            </select>
            <small className="hint">
              Ideal moisture {selectedTargets.idealMin}% - {selectedTargets.idealMax}% | Recommended threshold{' '}
              {selectedTargets.recommendedThreshold}% | Dataset: USDA + FAO mapping | Visual: {selectedPlant.appearance}
            </small>
          </label>

          <label>
            Moisture Threshold: <strong>{threshold}%</strong>
            <input
              type="range"
              min="10"
              max="85"
              value={threshold}
              onChange={(e) => setThreshold(Number(e.target.value))}
            />
          </label>

          <label>
            Soil Type
            <select value={soilType} onChange={(e) => setSoilType(e.target.value)}>
              {Object.entries(SOIL_TYPES).map(([key, info]) => (
                <option key={key} value={key}>
                  {info.label}
                </option>
              ))}
            </select>
          </label>

          <label>
            Temperature: <strong>{temp} deg C</strong>
            <input type="range" min="10" max="45" value={temp} onChange={(e) => setTemp(Number(e.target.value))} />
          </label>

          <label>
            Humidity: <strong>{humidity}%</strong>
            <input
              type="range"
              min="15"
              max="95"
              value={humidity}
              onChange={(e) => setHumidity(Number(e.target.value))}
            />
          </label>

          <div className="inline-controls">
            <button
              className={`button ${autoCycle ? 'active' : ''}`}
              onClick={() => setAutoCycle((prev) => !prev)}
            >
              {autoCycle ? 'Auto Day/Night: ON' : 'Auto Day/Night: OFF'}
            </button>
            <button className="button" onClick={() => setIsNight((prev) => !prev)} disabled={autoCycle}>
              Toggle {isNight ? 'Day' : 'Night'}
            </button>
          </div>

          <div className="inline-controls">
            <button className={`button ${isRunning ? 'active' : ''}`} onClick={() => setIsRunning((prev) => !prev)}>
              {isRunning ? 'Stop Simulation' : 'Start Simulation'}
            </button>
            <select value={manualPump} onChange={(e) => setManualPump(e.target.value)}>
              <option value="auto">Pump Control: AUTO</option>
              <option value="on">Manual Override: FORCE ON</option>
              <option value="off">Manual Override: FORCE OFF</option>
            </select>
          </div>

          <div className="report-tools">
            <button className="button report-button" onClick={downloadReportPdf} disabled={isGeneratingReport}>
              {isGeneratingReport ? 'Building 24h PDF report...' : 'Download 24h Simulation PDF'}
            </button>
            <p className="hint">Last report: {lastReportGeneratedAt}</p>
          </div>
        </section>

        <section className="panel flow-panel">
          <h2>Signal Chain In This Loop</h2>
          <p className="flow-summary">{controllerDecision}</p>
          <div className="flow-chain">
            <article className={`flow-node ${flowStep >= 1 ? 'active' : ''}`}>
              <h3>1. Soil Moisture Sensor</h3>
              <p>Reading: {Math.round(moisture)}%</p>
              <p className="muted-text">Sensor sends analog value to Arduino ADC input.</p>
            </article>

            <article className={`flow-node ${flowStep >= 2 ? 'active' : ''}`}>
              <h3>2. Arduino Controller</h3>
              <p>Threshold: {effectiveThreshold}%</p>
              <p className="muted-text">Compares reading with threshold and hysteresis window.</p>
            </article>

            <article className={`flow-node ${flowStep >= 3 ? 'active' : ''}`}>
              <h3>3. Relay + Pump</h3>
              <p>Status: {isPumpOn ? 'ON' : 'OFF'}</p>
              <p className="muted-text">Digital output toggles relay, relay drives pump motor.</p>
            </article>

            <article className={`flow-node ${flowStep >= 4 ? 'active' : ''}`}>
              <h3>4. Water to Plant</h3>
              <p>{isPumpOn ? 'Irrigating root zone now.' : 'Standing by for next dry event.'}</p>
              <p className="muted-text">Moisture rises through watering and feedback closes the loop.</p>
            </article>
          </div>
        </section>

        <section className="panel metrics">
          <h2>Telemetry Snapshot</h2>
          <p className="panel-note">Readings update every tick, then render to the trend graph.</p>
          <div className="metrics-grid">
            <article className="metric-card">
              <span>Soil Moisture</span>
              <strong className={plantStatus.tone}>{Math.round(moisture)}%</strong>
            </article>
            <article className="metric-card">
              <span>Pump Status</span>
              <strong className={isPumpOn ? 'good' : 'danger'}>{isPumpOn ? 'ON' : 'OFF'}</strong>
            </article>
            <article className="metric-card">
              <span>Time of Day</span>
              <strong>{dayNightText}</strong>
            </article>
            <article className="metric-card">
              <span>Clock</span>
              <strong>{clockLabel}</strong>
            </article>
            <article className="metric-card">
              <span>Soil Type</span>
              <strong>{SOIL_TYPES[soilType].label}</strong>
            </article>
            <article className="metric-card">
              <span>Plant Type</span>
              <strong>{selectedPlant.label}</strong>
            </article>
            <article className="metric-card">
              <span>Plant Water Need</span>
              <strong>{selectedPlant.waterNeed}</strong>
            </article>
            <article className="metric-card">
              <span>Controller Mode</span>
              <strong>{manualPump === 'auto' ? 'AUTO' : manualPump.toUpperCase()}</strong>
            </article>
          </div>

          <div className="chart-wrap">
            <h3>Moisture Trend</h3>
            <ResponsiveContainer width="100%" height={200}>
              <LineChart data={history}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(43,56,45,0.2)" />
                <XAxis dataKey="tick" tick={{ fill: '#506151', fontSize: 12 }} />
                <YAxis domain={[0, 100]} tick={{ fill: '#506151', fontSize: 12 }} />
                <Tooltip />
                <Line
                  type="monotone"
                  dataKey="moisture"
                  stroke="#2f7d4a"
                  strokeWidth={3}
                  dot={false}
                  isAnimationActive
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="panel logs">
          <h2>Controller Trace</h2>
          <p className="panel-note">Latest entry on top with timestamps from the running simulation.</p>
          <div className="code-block">
            <p>sensorPct = map(analogRead(A0), dryRaw, wetRaw, 0, 100);</p>
            <p>if (nightMode) threshold = baseThreshold - 8;</p>
            <p>if (sensorPct &lt; threshold) relayPin = HIGH;</p>
            <p>if (sensorPct &gt; threshold + hysteresis) relayPin = LOW;</p>
            <p>pumpState = relayPin ? ON : OFF;</p>
          </div>
          <ul>
            {logs.map((entry) => (
              <li key={entry.id} className={entry.level}>
                <span>{entry.at}</span> {entry.text}
              </li>
            ))}
          </ul>
        </section>
      </main>
    </div>
  );
}

export default App;

import { useEffect, useMemo, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { BusinessLead } from '../types.ts';

interface BusinessMapProps {
  leads: BusinessLead[];
  selectedId?: string | null;
  onSelectLead?: (id: string) => void;
  onOpenLead?: (id: string) => void;
  heightClass?: string;
}

type MappableLead = BusinessLead & { lat: number; lng: number };

const OSM_TILES_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
const OSM_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors';

function createPinIcon(selected: boolean): L.DivIcon {
  const size = selected ? 36 : 28;
  const fill = selected ? '#1D4ED8' : '#0F172A';
  const stroke = selected ? '#BFDBFE' : '#FFFFFF';
  return L.divIcon({
    className: 'leadradar-map-pin',
    html:
      `<div style="width:${size}px;height:${size}px;line-height:1;">` +
      `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">` +
      `<path d="M12 22s7-6.1 7-12a7 7 0 1 0-14 0c0 5.9 7 12 7 12Z" fill="${fill}" stroke="${stroke}" stroke-width="2"/>` +
      `<circle cx="12" cy="10" r="2.6" fill="#FFFFFF"/>` +
      `</svg></div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size],
    popupAnchor: [0, -size + 4],
  });
}

function buildPopupContent(
  lead: BusinessLead,
  onOpen?: (id: string) => void
): HTMLElement {
  const root = document.createElement('div');
  root.style.minWidth = '170px';
  root.style.maxWidth = '240px';
  root.style.fontFamily = 'inherit';

  const title = document.createElement('p');
  title.textContent = lead.name;
  title.style.cssText =
    'margin:0;font-weight:600;font-size:13px;line-height:1.3;color:#0f172a;';
  root.appendChild(title);

  const category = document.createElement('p');
  category.textContent = lead.category;
  category.style.cssText = 'margin:2px 0 0;font-size:11px;color:#64748b;';
  root.appendChild(category);

  if (lead.address) {
    const address = document.createElement('p');
    address.textContent = lead.address;
    address.style.cssText =
      'margin:4px 0 0;font-size:11px;line-height:1.35;color:#475569;';
    root.appendChild(address);
  }

  if (lead.telegramHandle) {
    const tg = document.createElement('p');
    tg.textContent = lead.telegramHandle;
    tg.style.cssText =
      'margin:4px 0 0;font-size:11px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;color:#0369a1;';
    root.appendChild(tg);
  }

  if (onOpen) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Открыть карточку';
    button.style.cssText =
      'margin-top:8px;padding:0;border:none;background:none;color:#1d4ed8;font-size:12px;font-weight:500;text-decoration:underline;cursor:pointer;';
    button.addEventListener('click', (evt) => {
      evt.preventDefault();
      evt.stopPropagation();
      onOpen(lead.id);
    });
    root.appendChild(button);
  }

  return root;
}

export function BusinessMap({
  leads,
  selectedId,
  onSelectLead,
  onOpenLead,
  heightClass = 'h-[460px]',
}: BusinessMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markersRef = useRef<Map<string, L.Marker>>(new Map());
  const callbacksRef = useRef({ onSelectLead, onOpenLead, selectedId });

  useEffect(() => {
    callbacksRef.current = { onSelectLead, onOpenLead, selectedId };
  }, [onSelectLead, onOpenLead, selectedId]);

  const mappable = useMemo(
    () =>
      leads.filter(
        (l): l is MappableLead =>
          typeof l.lat === 'number' &&
          typeof l.lng === 'number' &&
          Number.isFinite(l.lat) &&
          Number.isFinite(l.lng)
      ),
    [leads]
  );

  const mappableRef = useRef<MappableLead[]>(mappable);
  mappableRef.current = mappable;

  const markersKey = mappable
    .map(
      (l) =>
        `${l.id}|${l.name}|${l.category}|${l.address ?? ''}|${l.telegramHandle ?? ''}|${l.lat}|${l.lng}`
    )
    .join('~');

  // Initialize Leaflet map once per mount
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const map = L.map(container, {
      zoomControl: true,
      scrollWheelZoom: true,
      worldCopyJump: true,
    }).setView([55.7558, 37.6173], 4);

    L.tileLayer(OSM_TILES_URL, {
      maxZoom: 19,
      attribution: OSM_ATTRIBUTION,
    }).addTo(map);

    map.on('click', () => {
      // Clicking empty map area clears nothing, just closes popups (Leaflet default)
    });

    mapRef.current = map;
    markersRef.current = new Map();

    return () => {
      map.remove();
      mapRef.current = null;
      markersRef.current = new Map();
    };
  }, []);

  // Sync markers with current leads
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const currentLeads = mappableRef.current;
    const markers = markersRef.current;
    const activeIds = new Set(currentLeads.map((l) => l.id));

    for (const [id, marker] of markers.entries()) {
      if (!activeIds.has(id)) {
        marker.remove();
        markers.delete(id);
      }
    }

    for (const lead of currentLeads) {
      const existing = markers.get(lead.id);
      if (existing) {
        existing.setLatLng([lead.lat, lead.lng]);
        existing.options.title = lead.name;
        const popup = existing.getPopup();
        if (popup) {
          existing.setPopupContent(buildPopupContent(lead, callbacksRef.current.onOpenLead));
        } else {
          existing.bindPopup(buildPopupContent(lead, callbacksRef.current.onOpenLead));
        }
        continue;
      }

      const marker = L.marker([lead.lat, lead.lng], {
        icon: createPinIcon(callbacksRef.current.selectedId === lead.id),
        title: lead.name,
        keyboard: true,
      });
      marker.bindPopup(buildPopupContent(lead, callbacksRef.current.onOpenLead));
      marker.on('click', () => {
        callbacksRef.current.onSelectLead?.(lead.id);
      });
      marker.addTo(map);
      markers.set(lead.id, marker);
    }
  }, [markersKey]);

  // Update selected styling, viewport and popup
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const currentLeads = mappableRef.current;
    const markers = markersRef.current;

    for (const lead of currentLeads) {
      const marker = markers.get(lead.id);
      if (!marker) continue;
      const isSelected = selectedId === lead.id;
      marker.setIcon(createPinIcon(isSelected));
      marker.setZIndexOffset(isSelected ? 1000 : 0);
    }

    if (currentLeads.length === 0) return;

    if (selectedId) {
      const target = currentLeads.find((l) => l.id === selectedId);
      if (target) {
        map.panTo([target.lat, target.lng]);
        if (map.getZoom() < 14) {
          map.setZoom(14);
        }
        const marker = markers.get(target.id);
        if (marker && !marker.isPopupOpen()) {
          marker.openPopup();
        }
        return;
      }
    }

    if (currentLeads.length === 1) {
      map.setView([currentLeads[0].lat, currentLeads[0].lng], 14);
      return;
    }

    const bounds = L.latLngBounds(
      currentLeads.map((l) => [l.lat, l.lng] as [number, number])
    );
    map.fitBounds(bounds, { padding: [32, 32], maxZoom: 15 });
  }, [markersKey, selectedId]);

  return (
    <div
      className={`w-full ${heightClass} rounded-xl overflow-hidden border border-slate-200 bg-slate-100 relative z-0 isolate`}
    >
      <div
        ref={containerRef}
        className="w-full h-full"
        role="region"
        aria-label="Карта бизнесов на OpenStreetMap"
      />
    </div>
  );
}

'use client';

import { useEffect, useRef } from 'react';
import type { Map as LeafletMap, Marker } from 'leaflet';

const DEFAULT_CENTER: [number, number] = [32.4, 53.7];

export function MapPicker({
  latitude,
  longitude,
  onLocationChange,
}: {
  latitude: number | null;
  longitude: number | null;
  onLocationChange: (latitude: number, longitude: number) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const markerRef = useRef<Marker | null>(null);
  const placeMarkerRef = useRef<((latitude: number, longitude: number) => void) | null>(null);
  const onLocationChangeRef = useRef(onLocationChange);
  const initialLocationRef = useRef({ latitude, longitude });

  useEffect(() => {
    onLocationChangeRef.current = onLocationChange;
  }, [onLocationChange]);

  useEffect(() => {
    let disposed = false;
    void import('leaflet').then((L) => {
      if (disposed || !containerRef.current) return;
      const { latitude: initialLatitude, longitude: initialLongitude } = initialLocationRef.current;
      const hasLocation = initialLatitude !== null && initialLongitude !== null;
      const map = L.map(containerRef.current, { scrollWheelZoom: false }).setView(
        hasLocation ? [initialLatitude, initialLongitude] : DEFAULT_CENTER,
        hasLocation ? 16 : 5,
      );
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      }).addTo(map);

      const placeMarker = (nextLatitude: number, nextLongitude: number) => {
        if (!markerRef.current) {
          markerRef.current = L.marker([nextLatitude, nextLongitude], {
            draggable: true,
            icon: L.divIcon({
              className: 'admin-map-marker',
              html: '<span></span>',
              iconSize: [26, 34],
              iconAnchor: [13, 30],
            }),
          }).addTo(map);
          markerRef.current.on('dragend', () => {
            const point = markerRef.current?.getLatLng();
            if (point) onLocationChangeRef.current(point.lat, point.lng);
          });
        } else {
          markerRef.current.setLatLng([nextLatitude, nextLongitude]);
        }
      };

      placeMarkerRef.current = placeMarker;
      if (hasLocation) placeMarker(initialLatitude, initialLongitude);
      map.on('click', (event) => {
        placeMarker(event.latlng.lat, event.latlng.lng);
        onLocationChangeRef.current(event.latlng.lat, event.latlng.lng);
      });
      mapRef.current = map;
      window.requestAnimationFrame(() => map.invalidateSize());
    });

    return () => {
      disposed = true;
      mapRef.current?.remove();
      mapRef.current = null;
      markerRef.current = null;
      placeMarkerRef.current = null;
    };
    // The map instance is created once; current selection changes are handled by map events.
  }, []);

  useEffect(() => {
    if (latitude === null || longitude === null) {
      markerRef.current?.remove();
      markerRef.current = null;
      return;
    }
    placeMarkerRef.current?.(latitude, longitude);
  }, [latitude, longitude]);

  return (
    <div className="admin-map-picker">
      <div
        ref={containerRef}
        className="admin-map-picker-canvas"
        role="region"
        aria-label="انتخاب موقعیت فروشگاه روی نقشه"
      />
      <p className="admin-note">روی نقشه کلیک کن یا نشانگر را بکش تا موقعیت فروشگاه ثبت شود.</p>
      {latitude !== null && longitude !== null && (
        <p className="admin-map-coordinates" dir="ltr">
          {latitude.toFixed(6)}, {longitude.toFixed(6)}
        </p>
      )}
    </div>
  );
}

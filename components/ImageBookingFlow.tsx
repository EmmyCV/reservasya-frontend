import React, { useEffect, useState, useRef } from "react";
import FullCalendar from "@fullcalendar/react";
import dayGridPlugin from "@fullcalendar/daygrid";
import { supabase } from "../services/supabase";
import { Servicio } from "../types";
import { useAuth } from "../contexts/AuthContext";
import HourPicker from "./HourPicker";
import { eachDayOfInterval, format, parseISO } from "date-fns";

interface Props {
  service: Servicio | null;
  onClose: () => void;
}

const SUCCESS_GREEN = "#73A954"; // Color verde definido
const SUCCESS_LIGHT = "#99bf7a"; // Un verde un poco más claro para el hover/días disponibles

// --- Funciones de Utilidad ---
const darken = (hex: string, amt = 18) => {
  const c = hex.replace("#", "");
  let r = parseInt(c.substring(0, 2), 16);
  let g = parseInt(c.substring(2, 4), 16);
  let b = parseInt(c.substring(4, 6), 16);
  r = Math.max(0, r - amt);
  g = Math.max(0, g - amt);
  b = Math.max(0, b - amt);
  const toHex = (v: number) => v.toString(16).padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
};

const getContrastColor = (hex: string) => {
  const c = hex.replace("#", "");
  const r = parseInt(c.substring(0, 2), 16);
  const g = parseInt(c.substring(2, 4), 16);
  const b = parseInt(c.substring(4, 6), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.6 ? "#000000" : "#ffffff";
};

// --- Componente Principal ---
const ImageBookingFlow: React.FC<Props> = ({ service, onClose }) => {
  if (!service) return null;
  const { user } = useAuth();
  const calendarRef = useRef<any>(null);

  const [step, setStep] = useState(1);
  const [employees, setEmployees] = useState<any[]>([]);
  const [selectedEmployee, setSelectedEmployee] = useState<any | null>(null);
  const [selectedDate, setSelectedDate] = useState("");
  const [selectedHour, setSelectedHour] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Lógica de arrastre (drag-to-close)
  const startY = useRef<number | null>(null);
  const dragY = useRef(0);
  const [translateY, setTranslateY] = useState(100);
  const [isDragging, setIsDragging] = useState(false);
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    requestAnimationFrame(() => {
      setTranslateY(0);
      setIsOpen(true);
    });
  }, []);

  const closeWithAnimation = () => {
    setTranslateY(100);
    setTimeout(() => onClose(), 300);
  };

  const startDrag = (y: number) => {
    startY.current = y;
    setIsDragging(true);
  };

  const moveDrag = (y: number) => {
    if (startY.current === null) return;
    const delta = y - startY.current;
    dragY.current = delta;
    if (delta <= 0) return setTranslateY(0);
    const pct = Math.min(100, (delta / window.innerHeight) * 100);
    setTranslateY(pct);
  };

  const endDrag = () => {
    setIsDragging(false);
    if (dragY.current > 120) closeWithAnimation();
    else setTranslateY(0);
    startY.current = null;
    dragY.current = 0;
  };
  // Fin lógica arrastre

  // --- loadEmployees: misma lógica que BookingModal (no pedir foto) ---
  useEffect(() => {
    const loadEmployees = async () => {
      if (!service?.idServicio) return;
      try {
        const { data: empServData, error: empServError } = await supabase
          .from("empleado_servicio")
          // solicitamos idusuarioempleado, disponible, y sus datos de usuario (solo id, nombre, activo)
          .select("idusuarioempleado, disponible, usuario(id, nombre, activo)")
          .eq("idservicio", service.idServicio)
          .eq("usuario.activo", true);

        if (empServError) {
          console.error("Error carga especialistas:", empServError);
          setEmployees([]);
          return;
        }

        const resultado: any[] = [];
        const usados = new Set<string>();
        (empServData || []).forEach((item: any) => {
          if (!item.disponible) return;
          const usuario = Array.isArray(item.usuario) ? item.usuario[0] : item.usuario;
          if (!usuario) return;
          if (!usados.has(String(usuario.id))) {
            resultado.push({
              id: usuario.id,
              nombre: usuario.nombre,
            });
            usados.add(String(usuario.id));
          }
        });
        setEmployees(resultado);
      } catch (e) {
        console.error(e);
        setEmployees([]);
      }
    };
    loadEmployees();
  }, [service]);

  // Manejo click calendario
  const handleDateClick = (arg: any) => {
    setSelectedDate(arg.dateStr);
    setSelectedHour(null);
    setStep(3);
  };

  // --- fetchAvailableDays: igual a la lógica de CalendarPicker/BookingModal ---
  // recibe rango y devuelve eventos background para FullCalendar.
  const fetchAvailableDays = async (fetchInfo: any, successCallback: any) => {
    // Si no hay empleado seleccionado, devolvemos vacío (FullCalendar espera callback)
    if (!selectedEmployee) return successCallback([]);

    try {
      const startDate = parseISO(fetchInfo.startStr);
      const endDate = parseISO(fetchInfo.endStr);

      // construir lista de días entre start y end (inclusive)
      const days = eachDayOfInterval({ start: startDate, end: endDate });

      const availableEvents: any[] = [];

      for (const day of days) {
        const fechaStr = format(day, "yyyy-MM-dd");

        // omitir pasadas y lunes (mismo criterio que CalendarPicker)
        if (fechaStr < format(new Date(), "yyyy-MM-dd")) continue;
        if (day.getDay() === 1) continue; // lunes

        // obtener reservas para ese empleado en la fecha
        const { data: reservas } = await supabase
          .from("reserva")
          .select("hora, idservicio, estado")
          .eq("idempleado", selectedEmployee.id)
          .eq("fecha", fechaStr)
          .neq("estado", "cancelada");

        // obtener horario del empleado
        const { data: horarioEmpleado } = await supabase
          .from("empleado_horario")
          .select("horario(horainicio, horafin)")
          .eq("idusuarioempleado", selectedEmployee.id);

        if (!horarioEmpleado || horarioEmpleado.length === 0) {
          // sin horario no hay disponibilidad
          continue;
        }

        const h = Array.isArray(horarioEmpleado[0].horario)
          ? horarioEmpleado[0].horario[0]
          : horarioEmpleado[0].horario;

        if (!h) continue;

        const horaInicio = parseInt(h.horainicio.split(":")[0], 10);
        const horaFin = parseInt(h.horafin.split(":")[0], 10);

        // calcular horas ocupadas (considerando duracion de cada reserva consultando servicio)
        const horasOcupadas: number[] = [];
        for (const r of reservas ?? []) {
          const rh = parseInt(r.hora.split(":")[0], 10);
          // si queremos considerar la duración de cada reserva, consultamos su servicio
          try {
            const { data: servData } = await supabase
              .from("servicio")
              .select("duracion")
              .eq("idservicio", r.idservicio)
              .single();
            const duracionReserva = Math.ceil((servData?.duracion ?? 60) / 60);
            for (let i = 0; i < duracionReserva; i++) {
              horasOcupadas.push(rh + i);
            }
          } catch {
            // si falla la consulta del servicio, asumimos 1h para esa reserva
            horasOcupadas.push(rh);
          }
        }

        // duracion del servicio que queremos agendar
        const duracionServicio = Math.ceil((service.duracion ?? 60) / 60);

        // comprobar si hay al menos un bloque libre entre horaInicio y horaFin
        let libre = false;
        for (let hCheck = horaInicio; hCheck + duracionServicio <= horaFin; hCheck++) {
          let bloqueLibre = true;
          for (let i = 0; i < duracionServicio; i++) {
            if (horasOcupadas.includes(hCheck + i)) {
              bloqueLibre = false;
              break;
            }
          }
          if (bloqueLibre) {
            libre = true;
            break;
          }
        }

        if (libre) {
          availableEvents.push({
            start: fechaStr,
            display: "background",
            color: SUCCESS_LIGHT,
          });
        }
      }

      successCallback(availableEvents);
    } catch (err) {
      console.error("fetchAvailableDays error:", err);
      successCallback([]);
    }
  };

  // Confirmar reserva (igual que antes)
  const handleConfirm = async () => {
    setError(null);
    if (!user || !selectedEmployee || !selectedDate || !selectedHour) {
      return setError("Completa especialista, fecha y hora.");
    }
    setLoading(true);

    try {
      const horaInicio = `${selectedHour}:00`;
      const duracion = Math.ceil((service.duracion ?? 60) / 60);

      // consultar reservas existentes para ese empleado y fecha
      const { data: reservas } = await supabase
        .from("reserva")
        .select("hora")
        .eq("idempleado", selectedEmployee.id)
        .eq("fecha", selectedDate);

      const horasOcupadas = reservas?.map((r: any) => parseInt(r.hora.split(":")[0])) || [];
      const inicio = parseInt(selectedHour.split(":")[0]);

      for (let i = 0; i < duracion; i++) {
        if (horasOcupadas.includes(inicio + i)) {
          setError("Ese horario ya está ocupado.");
          setLoading(false);
          return;
        }
      }

      const { error: insertError } = await supabase.from("reserva").insert({
        idusuariocliente: user.id,
        idempleado: selectedEmployee.id,
        idservicio: service.idServicio,
        fecha: selectedDate,
        hora: horaInicio,
        estado: "pendiente",
        disponible: false,
      });

      if (insertError) throw insertError;

      setSuccess(true);
      setStep(5);
    } catch (e) {
      console.error("Error creando reserva:", e);
      setError("No se pudo crear la reserva.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center">
      <div
        onClick={closeWithAnimation}
        className="absolute inset-0 bg-black transition-opacity"
        style={{ opacity: isOpen && translateY === 0 ? 0.4 : 0, pointerEvents: isOpen ? "auto" : "none" }}
      />
      <div
        onTouchStart={(e) => startDrag(e.touches[0].clientY)}
        onTouchMove={(e) => moveDrag(e.touches[0].clientY)}
        onTouchEnd={endDrag}
        onMouseDown={(e) => startDrag(e.clientY)}
        onMouseMove={(e) => isDragging && moveDrag(e.clientY)}
        onMouseUp={endDrag}
        className="relative w-full max-w-4xl bg-white rounded-t-xl shadow-xl"
        style={{
          transform: `translateY(${translateY}%)`,
          transition: isDragging ? "none" : "transform 260ms ease-out",
          maxHeight: "90vh",
          overflow: "auto",
        }}
      >
        <div className="w-full flex justify-center py-2">
          <div className="w-10 h-1.5 rounded-full bg-gray-300" />
        </div>
        <div className="p-4">
          <div className="flex justify-between mb-4">
            <h3 className="text-xl font-semibold">Agendar: {service.nombre}</h3>
            <button onClick={closeWithAnimation}>✕</button>
          </div>

          {/* === PASO 1: Elegir especialista === */}
          {step === 1 && (
            <>
              <p className="text-sm text-gray-600 mb-4">1. Elige especialista</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {employees.map((emp) => (
                  <div key={emp.id} className="flex items-center justify-between p-3 border rounded">
                    <div className="flex items-center gap-3">
                      <div className="w-12 h-12 rounded-full flex items-center justify-center bg-gray-100 text-gray-400 text-xl">
                        👤
                      </div>
                      <div>
                        <p className="font-medium">{emp.nombre}</p>
                        <p className="text-xs text-gray-500">Especialista</p>
                      </div>
                    </div>
                    <button
                      onClick={() => {
                        setSelectedEmployee(emp);
                        setStep(2);
                      }}
                      className="px-3 py-2 rounded"
                      style={{ background: SUCCESS_GREEN, color: getContrastColor(SUCCESS_GREEN), borderColor: darken(SUCCESS_GREEN) }}
                    >
                      Seleccionar
                    </button>
                  </div>
                ))}
              </div>
            </>
          )}

          {/* === PASO 2: Calendario y Fecha === */}
          {step === 2 && selectedEmployee && (
            <>
              <p className="text-sm text-gray-600 mb-4">2. Selecciona una fecha disponible con {selectedEmployee.nombre}</p>
              <div className="flex flex-col md:flex-row gap-4">
                <div className="flex-1 booking-calendar-override">
                  <FullCalendar
                    ref={calendarRef}
                    plugins={[dayGridPlugin]}
                    initialView="dayGridMonth"
                    dateClick={handleDateClick}
                    validRange={{ start: new Date().toISOString().split("T")[0] }}
                    height="auto"
                    headerToolbar={{
                      left: 'prev',
                      center: 'title',
                      right: 'next'
                    }}
                    customButtons={{
                      prev: {
                        text: '< Prev Month',
                        click: () => calendarRef.current?.getApi().prev()
                      },
                      next: {
                        text: 'Next Month >',
                        click: () => calendarRef.current?.getApi().next()
                      }
                    }}
                    eventSources={[{
                      // FullCalendar acepta una función (start,end,successCallback)
                      events: (fetchInfo: any, successCallback: any) => fetchAvailableDays(fetchInfo, successCallback)
                    }]}
                    eventDisplay="background"
                    dayMaxEvents={true}
                    dayHeaderContent={(arg) => {
                      return (
                        <div className="text-xs uppercase font-medium text-center">
                          {arg.text}
                        </div>
                      );
                    }}
                    dayCellContent={(arg) => {
                      const dateStr = arg.date.toISOString().split('T')[0];
                      const isSelected = dateStr === selectedDate;

                      return (
                        <div
                          className={`text-center py-2 font-medium cursor-pointer transition-colors ${isSelected
                            ? 'bg-current text-white rounded-md'
                            : 'hover:bg-gray-100 rounded-md'
                          }`}
                          style={{
                            backgroundColor: isSelected ? SUCCESS_GREEN : 'transparent',
                            color: isSelected ? 'white' : 'inherit'
                          }}
                        >
                          {arg.dayNumberText}
                        </div>
                      );
                    }}
                    titleFormat={{ year: 'numeric', month: 'long' }}
                  />
                </div>
                <div className="md:w-80 mt-4 md:mt-0">
                  <button onClick={() => setStep(1)} className="text-sm text-gray-600 underline">
                    ← Cambiar especialista
                  </button>
                </div>
              </div>
            </>
          )}

          {/* === PASO 3: Selección de Hora (Usando HourPicker.tsx) === */}
          {step === 3 && selectedEmployee && selectedDate && (
            <>
              <p className="text-sm text-gray-600 mb-4">3. Selecciona una hora</p>
              <HourPicker
                idEmpleado={String(selectedEmployee.id)}
                fecha={selectedDate}
                idservicio={service.idServicio}
                duracionServicio={Math.ceil((service.duracion ?? 60) / 60)}
                selectedHora={selectedHour || undefined}
                onSelectHora={(h) => {
                  setSelectedHour(h);
                  setStep(4);
                }}
              />
              <button onClick={() => setStep(2)} className="mt-4 underline text-sm">
                ← Cambiar fecha
              </button>
            </>
          )}

          {/* === PASO 4: Confirmar === */}
          {step >= 4 && selectedHour && (
            <>
              <p className="text-sm text-gray-600 mb-4">4. Confirmar</p>
              <div className="p-4 border bg-gray-50 rounded">
                <p><strong>Servicio:</strong> {service.nombre}</p>
                <p><strong>Especialista:</strong> {selectedEmployee?.nombre}</p>
                <p><strong>Fecha:</strong> {selectedDate}</p>
                <p><strong>Hora:</strong> {selectedHour}</p>
                {error && <p className="text-red-500 mt-2">{error}</p>}
                <div className="mt-4 flex gap-2 flex-wrap">
                  <button onClick={() => setStep(3)} className="px-3 py-2 rounded border">
                    ← Cambiar hora
                  </button>
                  <button
                    onClick={handleConfirm}
                    disabled={loading}
                    className="px-4 py-2 rounded"
                    style={{ background: SUCCESS_GREEN, color: getContrastColor(SUCCESS_GREEN) }}
                  >
                    {loading ? "Guardando..." : "Confirmar reserva"}
                  </button>
                </div>
              </div>
            </>
          )}

          {/* === PASO 5: Éxito === */}
          {step === 5 && success && (
            <div className="text-center p-6">
              <h4 className="text-xl font-semibold" style={{ color: SUCCESS_GREEN }}>
                ¡Reserva creada!
              </h4>
              <p className="mt-2">
                Tu reserva para <strong>{service.nombre}</strong> con <strong>{selectedEmployee?.nombre}</strong> el <strong>{selectedDate}</strong> a las <strong>{selectedHour}</strong> fue registrada.
              </p>
              <button
                onClick={closeWithAnimation}
                className="mt-4 px-4 py-2 rounded"
                style={{ background: SUCCESS_GREEN, color: getContrastColor(SUCCESS_GREEN) }}
              >
                Cerrar
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default ImageBookingFlow;

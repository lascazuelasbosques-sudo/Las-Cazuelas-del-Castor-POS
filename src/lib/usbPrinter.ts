// USB Cable Thermal Printer Service (Optimized for 50mm x 60mm Tickets)
// Supports Direct WebUSB, Web Serial, and System Driver Print (50x60mm)

import { getTicketLogoUrl, getCachedRasterLogo, getCachedRasterLogoSync } from "./logoBase64";
import { consolidateReceiptItems } from "./receiptUtils";

export interface UsbPrinterDiagnostic {
  connected: boolean;
  deviceName: string;
  connectionType: 'webusb' | 'webserial' | 'system' | 'none';
  lastError?: string;
  isIframeRestricted?: boolean;
}

let connectedUsbDevice: any | null = null;
let usbInterfaceNumber: number = 0;
let usbEndpointNumber: number = 1;
let connectedSerialPort: any | null = null;

let currentDiagnostic: UsbPrinterDiagnostic = {
  connected: false,
  deviceName: 'No conectada',
  connectionType: 'none',
  isIframeRestricted: typeof window !== 'undefined' && window.self !== window.top
};

export function getUsbPrinterDiagnostic(): UsbPrinterDiagnostic {
  return { ...currentDiagnostic };
}

// Auto-connect to previously authorized WebUSB / WebSerial printer on app load
export async function autoConnectUsbPrinter(): Promise<UsbPrinterDiagnostic> {
  const nav = navigator as any;

  // Try auto-reconnecting existing WebUSB device
  if (nav?.usb?.getDevices) {
    try {
      const devices = await nav.usb.getDevices();
      if (devices && devices.length > 0) {
        const device = devices[0];
        await device.open();
        if (!device.configuration) {
          await device.selectConfiguration(1);
        }
        const interfaces = device.configuration?.interfaces || [];
        let claimedIface: any = null;
        let foundOutEndpoint: any = null;

        for (const iface of interfaces) {
          for (const alt of (iface.alternates || [])) {
            const outEp = alt.endpoints?.find((e: any) => e.direction === 'out');
            if (outEp) {
              try {
                await device.claimInterface(iface.interfaceNumber);
                claimedIface = iface;
                foundOutEndpoint = outEp;
                break;
              } catch (claimErr) {
                console.warn(`[USB Printer] Auto-connect couldn't claim iface ${iface.interfaceNumber}:`, claimErr);
              }
            }
          }
          if (claimedIface && foundOutEndpoint) break;
        }

        if (claimedIface && foundOutEndpoint) {
          usbInterfaceNumber = claimedIface.interfaceNumber;
          usbEndpointNumber = foundOutEndpoint.endpointNumber;
          connectedUsbDevice = device;
          connectedSerialPort = null;
          currentDiagnostic = {
            connected: true,
            deviceName: device.productName || device.manufacturerName || "DeTong DP27 / Impresora USB Directa",
            connectionType: 'webusb',
            isIframeRestricted: false
          };
          console.log("[USB Printer] Re-conexión WebUSB automática exitosa:", currentDiagnostic);
          return currentDiagnostic;
        }
      }
    } catch (err) {
      console.warn("[USB Printer] No se pudo reconectar WebUSB automáticamente:", err);
    }
  }

  // Try auto-reconnecting existing WebSerial port
  if (nav?.serial?.getPorts) {
    try {
      const ports = await nav.serial.getPorts();
      if (ports && ports.length > 0) {
        const port = ports[0];
        await port.open({ baudRate: 9600 });
        connectedSerialPort = port;
        connectedUsbDevice = null;
        currentDiagnostic = {
          connected: true,
          deviceName: "Impresora Cable USB (Puerto Serie/COM)",
          connectionType: 'webserial',
          isIframeRestricted: false
        };
        console.log("[USB Printer] Re-conexión WebSerial automática exitosa");
        return currentDiagnostic;
      }
    } catch (err) {
      console.warn("[USB Printer] No se pudo reconectar WebSerial automáticamente:", err);
    }
  }

  return currentDiagnostic;
}

// Connect via WebUSB (Direct USB Cable - Bypasses OS Print Spooler)
export async function connectWebUsbPrinter(): Promise<UsbPrinterDiagnostic> {
  const nav = navigator as any;

  if (!nav.usb) {
    throw new Error("Su navegador no soporta WebUSB. Utilice Google Chrome o Microsoft Edge.");
  }

  try {
    console.log("[USB Printer] Solicitando dispositivo USB directo (DeTong DP27 / Térmica)...");
    const device = await nav.usb.requestDevice({ filters: [] });
    
    await device.open();
    if (!device.configuration) {
      await device.selectConfiguration(1);
    }

    const interfaces = device.configuration?.interfaces || [];
    let claimedIface: any = null;
    let foundOutEndpoint: any = null;

    // 1. Try finding interface with Printer Class (7) or Vendor Class (255 / 0xFF) or any interface with an OUT endpoint
    for (const iface of interfaces) {
      for (const alt of (iface.alternates || [])) {
        const outEp = alt.endpoints?.find((e: any) => e.direction === 'out');
        if (outEp) {
          try {
            await device.claimInterface(iface.interfaceNumber);
            claimedIface = iface;
            foundOutEndpoint = outEp;
            break;
          } catch (claimErr) {
            console.warn(`[USB Printer] No se pudo reclamar interfaz ${iface.interfaceNumber}:`, claimErr);
          }
        }
      }
      if (claimedIface && foundOutEndpoint) break;
    }

    if (!claimedIface || !foundOutEndpoint) {
      // If WebUSB interface claim failed due to OS driver lock (e.g. DeTong Windows Driver active)
      console.warn("[USB Printer] Interfaz bloqueada por el driver del SO. Usando modo Driver de Sistema.");
      currentDiagnostic = {
        connected: true,
        deviceName: device.productName || device.manufacturerName || "DeTong DP27 (Driver del Sistema)",
        connectionType: 'system',
        isIframeRestricted: false
      };
      return currentDiagnostic;
    }

    usbInterfaceNumber = claimedIface.interfaceNumber;
    usbEndpointNumber = foundOutEndpoint.endpointNumber;
    connectedUsbDevice = device;
    connectedSerialPort = null;

    currentDiagnostic = {
      connected: true,
      deviceName: device.productName || device.manufacturerName || "DeTong DP27 / Impresora USB Directa",
      connectionType: 'webusb',
      isIframeRestricted: false
    };

    console.log("[USB Printer] Conexión WebUSB directa exitosa con DeTong DP27 / Impresora:", currentDiagnostic);
    return currentDiagnostic;
  } catch (error: any) {
    console.warn("[USB Printer] Error al conectar WebUSB:", error);
    
    const isPolicyRestricted = error.name === 'SecurityError' || 
      (error.message && error.message.toLowerCase().includes('permissions policy'));

    if (isPolicyRestricted) {
      currentDiagnostic = {
        connected: false,
        deviceName: "Acceso USB restringido en vista previa",
        connectionType: 'none',
        lastError: "Abra la aplicación en una pestaña nueva para otorgar permiso al puerto USB de DeTong DP27.",
        isIframeRestricted: true
      };
      throw new Error("El navegador bloquea el acceso USB dentro del marco de vista previa. Haga clic en 'Abrir en Nueva Pestaña' para conectar directamente con DeTong DP27.");
    }

    currentDiagnostic.lastError = error.message;
    throw error;
  }
}

// Connect via Web Serial (for USB-to-Serial / COM thermal printers)
export async function connectSerialPrinter(): Promise<UsbPrinterDiagnostic> {
  const nav = navigator as any;

  if (!nav.serial) {
    throw new Error("Su navegador no soporta WebSerial. Utilice Google Chrome o Microsoft Edge.");
  }

  try {
    console.log("[USB Serial] Solicitando puerto COM / Serie USB...");
    const port = await nav.serial.requestPort();
    await port.open({ baudRate: 9600 });

    connectedSerialPort = port;
    connectedUsbDevice = null;

    currentDiagnostic = {
      connected: true,
      deviceName: "Impresora Cable USB (Puerto Serie/COM)",
      connectionType: 'webserial',
      isIframeRestricted: false
    };

    return currentDiagnostic;
  } catch (error: any) {
    console.warn("[USB Serial] WebSerial no disponible:", error);
    const isPolicyRestricted = error.name === 'SecurityError' || 
      (error.message && error.message.toLowerCase().includes('permissions policy'));

    if (isPolicyRestricted) {
      currentDiagnostic = {
        connected: false,
        deviceName: "Acceso USB/Serie restringido en vista previa",
        connectionType: 'none',
        lastError: "Abra la aplicación en una pestaña nueva para otorgar permiso al puerto USB físico.",
        isIframeRestricted: true
      };
      throw new Error("El navegador bloquea el acceso Serie/USB dentro del marco de vista previa. Haga clic en 'Abrir en Nueva Pestaña' para conectar.");
    }

    currentDiagnostic.lastError = error.message;
    throw error;
  }
}

export async function disconnectUsbPrinter(): Promise<void> {
  if (connectedUsbDevice) {
    try {
      await connectedUsbDevice.releaseInterface(usbInterfaceNumber);
      await connectedUsbDevice.close();
    } catch (e) {
      console.warn("Error al cerrar WebUSB:", e);
    }
  }
  if (connectedSerialPort) {
    try {
      await connectedSerialPort.close();
    } catch (e) {
      console.warn("Error al cerrar Serial:", e);
    }
  }
  connectedUsbDevice = null;
  connectedSerialPort = null;
  currentDiagnostic = {
    connected: false,
    deviceName: 'No conectada',
    connectionType: 'none',
    isIframeRestricted: typeof window !== 'undefined' && window.self !== window.top
  };
}

// Send raw ESC/POS bytes over USB cable with auto-recovery and system fallback
export async function sendUsbRawData(data: Uint8Array): Promise<void> {
  // 1. Try sending via active WebUSB
  if (connectedUsbDevice) {
    try {
      await connectedUsbDevice.transferOut(usbEndpointNumber, data);
      console.log("[USB Printer] Datos enviados exitosamente por WebUSB.");
      return;
    } catch (usbErr) {
      console.warn("[USB Printer] Falló transferencia WebUSB. Intentando autorecupereación...", usbErr);
      try {
        const autoRes = await autoConnectUsbPrinter();
        if (autoRes.connected && connectedUsbDevice) {
          await connectedUsbDevice.transferOut(usbEndpointNumber, data);
          console.log("[USB Printer] Transferencia exitosa tras autorecuperación WebUSB.");
          return;
        }
      } catch (retryErr) {
        console.warn("[USB Printer] Falló reintento de autorecuperación WebUSB:", retryErr);
      }
    }
  }

  // 2. Try sending via active WebSerial
  if (connectedSerialPort && connectedSerialPort.writable) {
    try {
      const writer = connectedSerialPort.writable.getWriter();
      await writer.write(data);
      writer.releaseLock();
      console.log("[USB Printer] Datos enviados exitosamente por Puerto Serie.");
      return;
    } catch (serialErr) {
      console.warn("[USB Printer] Falló envío por Puerto Serie. Intentando autorecupereación...", serialErr);
      try {
        const autoRes = await autoConnectUsbPrinter();
        if (autoRes.connected && connectedSerialPort && connectedSerialPort.writable) {
          const writer = connectedSerialPort.writable.getWriter();
          await writer.write(data);
          writer.releaseLock();
          console.log("[USB Printer] Transferencia exitosa tras autorecuperación Serie.");
          return;
        }
      } catch (retryErr) {
        console.warn("[USB Printer] Falló reintento de autorecuperación Serie:", retryErr);
      }
    }
  }

  // 3. If direct USB or serial transfer is unavailable or failed, throw error to trigger caller fallback
  throw new Error("Impresora USB no conectada por cable directo. Se usará el driver del sistema.");
}

// Test printer communication by sending a ping command
export async function testPrinterCommunication(): Promise<{ success: boolean; message: string; connectionType: string }> {
  let diag = getUsbPrinterDiagnostic();
  if (!diag.connected || diag.connectionType === 'none') {
    diag = await autoConnectUsbPrinter();
  }

  const testBytes = build50x60TicketBytes({
    folio: "TEST",
    tableNumber: "TEST COMUNICACIÓN",
    items: [{ name: "Test de Respuesta USB OK", quantity: 1, price: 0 }],
    total: 0
  });

  try {
    await sendUsbRawData(testBytes);
    return {
      success: true,
      message: "¡Test de comunicación exitoso! La impresora respondió correctamente.",
      connectionType: currentDiagnostic.connectionType
    };
  } catch (err: any) {
    return {
      success: false,
      message: `Error de comunicación: ${err.message || "Sin respuesta del puerto de impresión."}`,
      connectionType: currentDiagnostic.connectionType
    };
  }
}

// Reconnect printer service by resetting interfaces and re-detecting ports
export async function reconnectPrinterService(): Promise<UsbPrinterDiagnostic> {
  console.log("[USB Printer] Reiniciando servicio de impresora USB...");
  await disconnectUsbPrinter();
  
  try {
    const autoRes = await autoConnectUsbPrinter();
    if (autoRes.connected) {
      console.log("[USB Printer] Servicio reconectado exitosamente:", autoRes);
      return autoRes;
    }
  } catch (e) {
    console.warn("[USB Printer] Re-conexión directa no encontró puerto previo:", e);
  }

  currentDiagnostic = {
    connected: true,
    deviceName: "Impresora por Driver de Sistema (CUPS / Spooler)",
    connectionType: 'system',
    isIframeRestricted: typeof window !== 'undefined' && window.self !== window.top
  };
  return currentDiagnostic;
}

// Text sanitizer for 50mm receipts
function sanitizeText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[áàäâ]/gi, 'a')
    .replace(/[éèëê]/gi, 'e')
    .replace(/[íìïî]/gi, 'i')
    .replace(/[óòöô]/gi, 'o')
    .replace(/[úùüû]/gi, 'u')
    .replace(/[ñ]/g, 'n')
    .replace(/[Ñ]/g, 'N')
    .replace(/[¿¡]/g, '')
    .replace(/[^\x20-\x7E\n\r\t]/g, ' ');
}

// Format line to strictly 30 columns (ideal for 54mm paper)
function format30Columns(left: string, right: string): string {
  const cleanLeft = sanitizeText(left);
  const cleanRight = sanitizeText(right);
  const availableSpace = 30 - cleanRight.length;

  if (cleanLeft.length >= availableSpace) {
    return cleanLeft.slice(0, Math.max(0, availableSpace - 1)) + " " + cleanRight + "\n";
  }

  const spaces = " ".repeat(Math.max(1, 30 - cleanLeft.length - cleanRight.length));
  return cleanLeft + spaces + cleanRight + "\n";
}

// Build ESC/POS bytes for 52x90mm ticket
export function build52x90TicketBytes(order: {
  folio?: string;
  customerName?: string;
  tableNumber?: string;
  orderType?: string;
  items?: Array<{ name: string; quantity: number; price: number; fillings?: string[]; hasExtraCheese?: boolean }>;
  total?: number;
  subtotal?: number;
  cardFee?: number;
  paymentMethod?: string;
  createdAt?: any;
  isPreAccount?: boolean;
}, logoRasterBytes?: Uint8Array): Uint8Array {
  const ESC = '\x1B';
  const GS = '\x1D';

  let itemsBody = "";
  let itemsSum = 0;
  const consolidatedItems = order.items && Array.isArray(order.items) ? consolidateReceiptItems(order.items) : [];
  if (consolidatedItems.length > 0) {
    consolidatedItems.forEach(item => {
      const extraStr = item.hasExtraCheese ? '+Q' : '';
      const lineTotal = (item.price || 0) * (item.quantity || 1);
      itemsSum += lineTotal;
      const leftCol = `${item.quantity} ${item.name.slice(0, 16)}${extraStr}`;
      const rightCol = `$${lineTotal.toFixed(0)}`;
      itemsBody += format30Columns(leftCol, rightCol);
    });
  } else {
    itemsBody = "Consumo General\n";
    itemsSum = order.total || 0;
  }

  const subtotalVal = order.subtotal !== undefined ? order.subtotal : itemsSum;
  const calculatedCardFee = order.cardFee !== undefined 
    ? order.cardFee 
    : Math.round(subtotalVal * 0.04);
  const cardTotalVal = subtotalVal + calculatedCardFee;

  const now = new Date();
  const dateStr = now.toLocaleDateString('es-MX', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const timeStr = now.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });
  const typeLabel = order.orderType === 'takeout' ? 'Llevar' : (order.tableNumber || 'Mesa');

  const headerTitle = order.isPreAccount ? "PRE-CUENTA / PENDIENTE\n" : "";
  const footerText = order.isPreAccount 
    ? "CUENTA PENDIENTE DE COBRO\nFavor liquidar en caja\n" 
    : "Gracias por su compra!\nVuelva pronto\n";

  let totalsBlock = "";
  if (order.isPreAccount) {
    totalsBlock += format30Columns("Subtotal:", `$${subtotalVal.toFixed(2)}`);
    totalsBlock += format30Columns("Comision Tarjeta (4%):", `+$${calculatedCardFee.toFixed(2)}`);
    totalsBlock += format30Columns("TOTAL C/TARJETA:", `$${cardTotalVal.toFixed(2)}`);
    totalsBlock += "------------------------------\n";
    totalsBlock += ESC + '\x45\x01' + GS + '\x21\x01' + format30Columns("TOTAL A PAGAR:", `$${(order.total || subtotalVal).toFixed(2)}`) + GS + '\x21\x00' + ESC + '\x45\x00';
  } else if (order.paymentMethod === 'card' || (order.cardFee && order.cardFee > 0)) {
    totalsBlock += format30Columns("Subtotal:", `$${subtotalVal.toFixed(2)}`);
    totalsBlock += format30Columns("Comision Tarjeta (4%):", `+$${calculatedCardFee.toFixed(2)}`);
    totalsBlock += "------------------------------\n";
    totalsBlock += ESC + '\x45\x01' + GS + '\x21\x01' + format30Columns("TOTAL TARJETA:", `$${(order.total || cardTotalVal).toFixed(2)}`) + GS + '\x21\x00' + ESC + '\x45\x00';
  } else {
    totalsBlock += ESC + '\x45\x01' + GS + '\x21\x01' + format30Columns("TOTAL:", `$${(order.total || subtotalVal).toFixed(2)}`) + GS + '\x21\x00' + ESC + '\x45\x00';
  }

  const commands =
    ESC + '\x40' +                      // Init
    ESC + '\x33\x14' +                  // Clean line spacing
    ESC + '\x61\x01' +                  // Center
    ESC + '\x45\x01' +                  // Bold ON
    GS + '\x21\x01' +                   // Double Height ON
    "LAS CAZUELAS DEL CASTOR\n" +
    GS + '\x21\x00' +                   // Double Height OFF
    headerTitle +
    `Folio:#${order.folio || '0'} | ${typeLabel}\n` +
    `Fecha: ${dateStr} ${timeStr}\n` +
    "------------------------------\n" +   // 30 dashes (52mm width)
    ESC + '\x61\x00' +                  // Left
    itemsBody +
    ESC + '\x45\x00' +                  // Bold OFF
    "------------------------------\n" +
    totalsBlock +
    ESC + '\x61\x01' +
    ESC + '\x45\x01' +
    footerText +
    ESC + '\x45\x00' +
    "\n\n";                            // 2 line feeds

  const textBytes = new TextEncoder().encode(commands);

  const effectiveLogoRaster = (logoRasterBytes && logoRasterBytes.length > 0)
    ? logoRasterBytes
    : getCachedRasterLogoSync();

  if (effectiveLogoRaster && effectiveLogoRaster.length > 0) {
    const initCmd = new TextEncoder().encode(ESC + '\x40' + ESC + '\x61\x01');
    const afterCommands =
      ESC + '\x33\x14' +
      ESC + '\x61\x01' +
      ESC + '\x45\x01' +
      GS + '\x21\x01' +
      "LAS CAZUELAS DEL CASTOR\n" +
      GS + '\x21\x00' +
      headerTitle +
      `Folio:#${order.folio || '0'} | ${typeLabel}\n` +
      `Fecha: ${dateStr} ${timeStr}\n` +
      "------------------------------\n" +
      ESC + '\x61\x00' +
      itemsBody +
      ESC + '\x45\x00' +
      "------------------------------\n" +
      totalsBlock +
      ESC + '\x61\x01' +
      ESC + '\x45\x01' +
      footerText +
      ESC + '\x45\x00' +
      "\n\n";
    const afterBytes = new TextEncoder().encode(afterCommands);

    const merged = new Uint8Array(initCmd.length + effectiveLogoRaster.length + afterBytes.length);
    merged.set(initCmd, 0);
    merged.set(effectiveLogoRaster, initCmd.length);
    merged.set(afterBytes, initCmd.length + effectiveLogoRaster.length);
    return merged;
  }

  return textBytes;
}

// Keep alias for compatibility
export const build50x60TicketBytes = build52x90TicketBytes;

// Async version that automatically includes the Cazuelas raster logo
export async function build52x90TicketBytesAsync(order: any): Promise<Uint8Array> {
  const raster = await getCachedRasterLogo();
  return build52x90TicketBytes(order, raster || undefined);
}
export const build50x60TicketBytesAsync = build52x90TicketBytesAsync;

// Send 52x90mm Test Ticket over USB Cable
export async function printUsbTestTicket(): Promise<void> {
  if (currentDiagnostic.connectionType === 'webusb' || currentDiagnostic.connectionType === 'webserial') {
    const ESC = '\x1B';
    const GS = '\x1D';
    const raster = await getCachedRasterLogo();
    const afterCommands =
      ESC + '\x33\x14' +                  // Clean line spacing
      ESC + '\x61\x01' +                  // Center
      ESC + '\x45\x01' +                  // Bold ON
      GS + '\x21\x01' +
      "LAS CAZUELAS DEL CASTOR\n" +
      GS + '\x21\x00' +
      "PRUEBA TICKET 52MM\n" +
      `Fecha: ${new Date().toLocaleDateString('es-MX')}\n` +
      "------------------------------\n" +   // 30 dashes
      ESC + '\x61\x00' +                  // Left
      format30Columns("Canal:", "Cable USB") +
      format30Columns("Formato:", "52mm Térmico") +
      format30Columns("Estado:", "Conectado OK") +
      "------------------------------\n" +
      ESC + '\x45\x01' +
      format30Columns("TOTAL:", "$0.00") +
      ESC + '\x45\x00' +
      ESC + '\x61\x01' +
      "Gracias por su compra!\n" +
      "Vuelva pronto\n" +
      "\n\n";

    if (raster && raster.length > 0) {
      const initCmd = new TextEncoder().encode(ESC + '\x40' + ESC + '\x61\x01');
      const afterBytes = new TextEncoder().encode(afterCommands);
      const merged = new Uint8Array(initCmd.length + raster.length + afterBytes.length);
      merged.set(initCmd, 0);
      merged.set(raster, initCmd.length);
      merged.set(afterBytes, initCmd.length + raster.length);
      await sendUsbRawData(merged);
    } else {
      const bytes = new TextEncoder().encode(ESC + '\x40' + afterCommands);
      await sendUsbRawData(bytes);
    }
    return;
  }

  // System print fallback for 52x90mm
  print52x90ViaSystem({
    folio: "0001",
    tableNumber: "Mesa 1",
    items: [
      { name: "Cazuela Pastor", quantity: 1, price: 95 },
      { name: "Queso Extra", quantity: 1, price: 15 },
      { name: "Refresco", quantity: 1, price: 30 }
    ],
    total: 140
  });
}

// Core HTML receipt printing engine using hidden iframe + safe fallback
export function printReceiptHtml(htmlContent: string): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      // 1. Clean up any previous print iframe
      const oldFrame = document.getElementById('receipt-print-frame');
      if (oldFrame) {
        try { document.body.removeChild(oldFrame); } catch (e) {}
      }

      // 2. Create isolated print iframe
      const iframe = document.createElement('iframe');
      iframe.id = 'receipt-print-frame';
      iframe.style.position = 'fixed';
      iframe.style.right = '0';
      iframe.style.bottom = '0';
      iframe.style.width = '0';
      iframe.style.height = '0';
      iframe.style.border = '0';
      iframe.style.visibility = 'hidden';
      document.body.appendChild(iframe);

      const frameDoc = iframe.contentWindow?.document;
      if (!frameDoc) {
        throw new Error("No frame doc");
      }

      const origin = typeof window !== 'undefined' ? window.location.origin : '';

      frameDoc.open();
      frameDoc.write(`
        <!DOCTYPE html>
        <html>
        <head>
          <meta charset="utf-8">
          ${origin ? `<base href="${origin}/">` : ''}
          <title>Recibo Las Cazuelas del Castor</title>
          <style>
            @page {
              size: 52mm auto;
              margin: 0;
            }
            html, body {
              margin: 0 !important;
              padding: 0 !important;
              top: 0 !important;
              left: 0 !important;
              background: #ffffff !important;
              color: #000000 !important;
              -webkit-print-color-adjust: exact !important;
              print-color-adjust: exact !important;
            }
            @media print {
              html, body {
                width: 52mm;
                max-width: 52mm;
                height: auto;
                margin: 0 !important;
                padding: 0 !important;
                background: #ffffff !important;
                color: #000000 !important;
                -webkit-print-color-adjust: exact !important;
                print-color-adjust: exact !important;
              }
              img {
                display: block !important;
                visibility: visible !important;
                max-width: 100% !important;
                -webkit-print-color-adjust: exact !important;
                print-color-adjust: exact !important;
              }
            }
            body {
              width: 52mm;
              max-width: 52mm;
              height: auto;
              margin: 0 !important;
              padding: 0 !important;
              font-family: Arial, "Helvetica Neue", Helvetica, sans-serif;
              color: #000000;
              background: #ffffff;
              box-sizing: border-box;
            }
            img {
              display: block;
              visibility: visible !important;
              -webkit-print-color-adjust: exact !important;
              print-color-adjust: exact !important;
            }
            * {
              box-sizing: border-box;
            }
          </style>
        </head>
        <body>
          ${htmlContent}
        </body>
        </html>
      `);
      frameDoc.close();

      const triggerPrint = () => {
        try {
          iframe.contentWindow?.focus();
          iframe.contentWindow?.print();
          resolve(true);
        } catch (printErr) {
          console.warn("[Printer] iframe.print() error, falling back to window.print:", printErr);
          fallbackToWindowPrint(htmlContent);
          resolve(false);
        } finally {
          setTimeout(() => {
            try {
              if (document.body.contains(iframe)) {
                document.body.removeChild(iframe);
              }
            } catch (e) {}
          }, 3500);
        }
      };

      // Ensure images are fully loaded before triggering print dialog
      const images = frameDoc.images;
      if (images && images.length > 0) {
        const promises = Array.from(images).map((img: HTMLImageElement) => {
          if (img.complete && img.naturalWidth > 0) return Promise.resolve();
          if ('decode' in img) {
            return img.decode().catch(() => Promise.resolve());
          }
          return new Promise<void>(res => {
            (img as any).onload = () => res();
            (img as any).onerror = () => res();
            setTimeout(res, 400);
          });
        });
        Promise.all(promises).then(() => {
          setTimeout(triggerPrint, 60);
        });
      } else {
        setTimeout(triggerPrint, 80);
      }
    } catch (err) {
      console.warn("[Printer] Could not print via iframe:", err);
      fallbackToWindowPrint(htmlContent);
      resolve(false);
    }
  });
}

function fallbackToWindowPrint(htmlContent: string) {
  let printEl = document.getElementById('print-ticket-active');
  if (!printEl) {
    printEl = document.createElement('div');
    printEl.id = 'print-ticket-active';
    document.body.appendChild(printEl);
  }
  printEl.innerHTML = htmlContent;
  document.body.classList.add('printing-ticket');

  setTimeout(() => {
    try {
      window.print();
    } catch (e) {
      console.error("[Printer] window.print() failed:", e);
    } finally {
      setTimeout(() => {
        document.body.classList.remove('printing-ticket');
      }, 1000);
    }
  }, 150);
}

// System print helper for 52x90mm receipt
export function print52x90ViaSystem(ticketData: {
  folio?: string;
  customerName?: string;
  tableNumber?: string;
  orderType?: string;
  items?: Array<{ name: string; quantity: number; price: number; fillings?: string[]; hasExtraCheese?: boolean }>;
  total?: number;
  subtotal?: number;
  cardFee?: number;
  paymentMethod?: string;
  isPreAccount?: boolean;
}): void {
  let itemsSum = 0;
  const consolidatedItems = ticketData.items && Array.isArray(ticketData.items) ? consolidateReceiptItems(ticketData.items) : [];
  const itemsList = consolidatedItems.length > 0 
    ? consolidatedItems.map(it => {
        const lineTotal = (it.price || 0) * (it.quantity || 1);
        itemsSum += lineTotal;
        const extraNote = it.hasExtraCheese ? ' (+Q)' : '';
        return `
          <div style="display: flex; justify-content: space-between; align-items: flex-start; font-size: 12px; margin: 2.5px 0; line-height: 1.25; color: #000000; font-family: Arial, sans-serif;">
            <span style="font-weight: 800; color: #000000; flex: 1; padding-right: 4px; word-break: break-word;">
              <strong style="font-size: 13px; font-weight: 900; color: #000000;">${it.quantity}x</strong> ${it.name}${extraNote}
            </span>
            <span style="font-weight: 900; font-size: 12.5px; color: #000000; white-space: nowrap; margin-left: 2px;">$${lineTotal.toFixed(0)}</span>
          </div>
        `;
      }).join('')
    : '<div style="text-align: center; font-size: 12px; font-weight: bold; color: #000000;">Consumo General</div>';

  if (!itemsSum) itemsSum = ticketData.total || 0;

  const subtotalVal = ticketData.subtotal !== undefined ? ticketData.subtotal : itemsSum;
  const calculatedCardFee = ticketData.cardFee !== undefined 
    ? ticketData.cardFee 
    : Math.round(subtotalVal * 0.04);
  const cardTotalVal = subtotalVal + calculatedCardFee;

  const preAccountHeader = ticketData.isPreAccount 
    ? '<div style="font-weight: 900; font-size: 11px; margin-top: 2px; text-transform: uppercase; border: 1.5px solid #000000; padding: 1.5px 3px; display: inline-block; color: #000000;">PRE-CUENTA / PENDIENTE</div>'
    : '';

  const footerNote = ticketData.isPreAccount
    ? 'CUENTA PENDIENTE DE COBRO<br/>FAVOR DE LIQUIDAR EN CAJA'
    : '¡GRACIAS POR SU COMPRA!<br/>VUELVA PRONTO';

  let totalsHtml = "";
  if (ticketData.isPreAccount) {
    totalsHtml = `
      <div style="display: flex; justify-content: space-between; font-size: 12px; font-weight: 800; color: #000000; margin-bottom: 2px;">
        <span>Subtotal (Efectivo):</span>
        <span>$${subtotalVal.toFixed(2)}</span>
      </div>
      <div style="display: flex; justify-content: space-between; font-size: 12px; font-weight: 800; color: #000000; margin-bottom: 2px;">
        <span>Comisión Tarjeta (4%):</span>
        <span>+$${calculatedCardFee.toFixed(2)}</span>
      </div>
      <div style="display: flex; justify-content: space-between; font-size: 12.5px; font-weight: 900; color: #000000; margin-bottom: 2px; border-bottom: 1.5px dashed #000000; padding-bottom: 2px;">
        <span>TOTAL C/ TARJETA:</span>
        <span>$${cardTotalVal.toFixed(2)}</span>
      </div>
      <div style="display: flex; justify-content: space-between; font-weight: 900; font-size: 15px; margin-top: 3px; border-top: 2px solid #000000; padding-top: 2px; color: #000000;">
        <span>TOTAL A PAGAR:</span>
        <span>$${(ticketData.total || subtotalVal).toFixed(2)}</span>
      </div>
    `;
  } else if (ticketData.paymentMethod === 'card' || (ticketData.cardFee && ticketData.cardFee > 0)) {
    totalsHtml = `
      <div style="display: flex; justify-content: space-between; font-size: 12px; font-weight: 800; color: #000000; margin-bottom: 2px;">
        <span>Subtotal:</span>
        <span>$${subtotalVal.toFixed(2)}</span>
      </div>
      <div style="display: flex; justify-content: space-between; font-size: 12px; font-weight: 800; color: #000000; margin-bottom: 2px;">
        <span>Comisión Tarjeta (4%):</span>
        <span>+$${calculatedCardFee.toFixed(2)}</span>
      </div>
      <div style="display: flex; justify-content: space-between; font-weight: 900; font-size: 15px; border-top: 2px solid #000000; padding-top: 3px; color: #000000;">
        <span>TOTAL TARJETA:</span>
        <span>$${(ticketData.total || cardTotalVal).toFixed(2)}</span>
      </div>
    `;
  } else {
    totalsHtml = `
      <div style="display: flex; justify-content: space-between; font-weight: 900; font-size: 15px; border-top: 2px solid #000000; padding-top: 3px; color: #000000;">
        <span>TOTAL:</span>
        <span>$${(ticketData.total || subtotalVal).toFixed(2)}</span>
      </div>
    `;
  }

  const now = new Date();
  const dateStr = now.toLocaleDateString('es-MX', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const timeStr = now.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });

  const logoUrl = getTicketLogoUrl();
  const ticketHtml = `
    <div style="width: 52mm; max-width: 52mm; height: auto; margin: 0; padding: 0 0.5mm; box-sizing: border-box; font-family: Arial, sans-serif;">
      <div style="text-align: center; margin-top: 0; margin-bottom: 2px; padding-top: 0;">
        <img src="${logoUrl}" alt="Logo Las Cazuelas del Castor" style="width: 20mm; height: 20mm; border-radius: 50%; object-fit: cover; margin: 0 auto 3px auto; display: block; filter: contrast(180%) brightness(90%); -webkit-filter: contrast(180%) brightness(90%);" />
        <div style="font-weight: 900; font-size: 13.5px; line-height: 1.15; color: #000000; letter-spacing: -0.3px; font-family: Arial, sans-serif;">LAS CAZUELAS DEL CASTOR</div>
        ${preAccountHeader}
      </div>
      <div style="text-align: center; font-size: 12px; font-weight: 900; margin-top: 2px; color: #000000; font-family: Arial, sans-serif;">FOLIO:#${ticketData.folio || '0001'} | ${ticketData.tableNumber || 'MESA'}</div>
      <div style="text-align: center; font-size: 11.5px; font-weight: 800; margin-top: 1px; color: #000000; font-family: Arial, sans-serif;">FECHA: ${dateStr} ${timeStr}</div>
      <div style="border-top: 1.5px dashed #000000; margin: 3px 0;"></div>
      <div>${itemsList}</div>
      <div style="border-top: 1.5px dashed #000000; margin: 3px 0;"></div>
      ${totalsHtml}
      <div style="text-align: center; font-size: 10.5px; margin-top: 4px; font-weight: 900; color: #000000; line-height: 1.25; font-family: Arial, sans-serif;">${footerNote}</div>
    </div>
  `;

  printReceiptHtml(ticketHtml);
}

// Keep alias for compatibility
export const print50x60ViaSystem = print52x90ViaSystem;

// Build ESC/POS bytes for 54mm Sales Report ticket (Daily / Weekly / Monthly)
export function build54mmSalesReportBytes(report: {
  periodLabel: string;
  totalSales: number;
  totalExpenses: number;
  totalTransactions: number;
  averageTicket?: number;
  totalCash?: number;
  totalCard?: number;
  totalTransfer?: number;
}): Uint8Array {
  const ESC = '\x1B';
  const timeStr = new Date().toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });
  const dateStr = new Date().toLocaleDateString('es-MX', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const net = (report.totalSales || 0) - (report.totalExpenses || 0);

  let body = "";
  body += format30Columns("Ventas Totales:", `$${(report.totalSales || 0).toFixed(2)}`);
  body += format30Columns("Gastos/Egresos:", `-$${(report.totalExpenses || 0).toFixed(2)}`);
  body += "------------------------------\n";
  body += format30Columns("FLUJO NETO:", `$${net.toFixed(2)}`);
  body += format30Columns("Transacciones:", `${report.totalTransactions || 0}`);
  if (report.averageTicket !== undefined) {
    body += format30Columns("Ticket Promed:", `$${report.averageTicket.toFixed(2)}`);
  }

  if (report.totalCash !== undefined || report.totalCard !== undefined || report.totalTransfer !== undefined) {
    body += "------------------------------\n";
    body += "METODOS DE PAGO:\n";
    if (report.totalCash !== undefined) body += format30Columns("  Efectivo:", `$${report.totalCash.toFixed(2)}`);
    if (report.totalCard !== undefined) body += format30Columns("  Tarjeta:", `$${report.totalCard.toFixed(2)}`);
    if (report.totalTransfer !== undefined) body += format30Columns("  Transfer:", `$${report.totalTransfer.toFixed(2)}`);
  }

  const commands =
    ESC + '\x40' +                      // Init
    ESC + '\x33\x12' +                  // Compact line spacing
    ESC + '\x61\x01' +                  // Center
    ESC + '\x45\x01' +                  // Bold ON
    "LAS CAZUELAS DEL CASTOR\n" +
    ESC + '\x45\x00' +
    "REPORTE GENERAL DE VENTAS\n" +
    `${report.periodLabel}\n` +
    `Emision: ${dateStr} ${timeStr}\n` +
    "------------------------------\n" +
    ESC + '\x61\x00' +                  // Left
    body +
    "------------------------------\n" +
    ESC + '\x61\x01' +                  // Center
    "Fin de Reporte de Ventas\n" +
    "\n\n";                            // 2 line feeds (~1cm bottom tolerance)

  return new TextEncoder().encode(commands);
}

// Print 54mm Sales Report via System Driver
export function print54mmSalesReportViaSystem(report: {
  periodLabel: string;
  totalSales: number;
  totalExpenses: number;
  totalTransactions: number;
  averageTicket?: number;
  totalCash?: number;
  totalCard?: number;
  totalTransfer?: number;
}): void {
  const net = (report.totalSales || 0) - (report.totalExpenses || 0);
  const timeStr = new Date().toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });
  const dateStr = new Date().toLocaleDateString('es-MX', { day: '2-digit', month: '2-digit', year: 'numeric' });

  let breakdownHtml = "";
  if (report.totalCash !== undefined || report.totalCard !== undefined || report.totalTransfer !== undefined) {
    breakdownHtml = `
      <div style="border-top: 2px dashed #000000; margin: 4px 0;"></div>
      <div style="font-weight: 900; font-size: 11px; margin-bottom: 2px; color: #000000;">MÉTODOS DE PAGO:</div>
      ${report.totalCash !== undefined ? `<div style="display:flex; justify-content:space-between; font-size:11.5px; font-weight:800; color:#000000;"><span>Efectivo:</span><b>$${report.totalCash.toFixed(2)}</b></div>` : ''}
      ${report.totalCard !== undefined ? `<div style="display:flex; justify-content:space-between; font-size:11.5px; font-weight:800; color:#000000;"><span>Tarjeta:</span><b>$${report.totalCard.toFixed(2)}</b></div>` : ''}
      ${report.totalTransfer !== undefined ? `<div style="display:flex; justify-content:space-between; font-size:11.5px; font-weight:800; color:#000000;"><span>Transfer:</span><b>$${report.totalTransfer.toFixed(2)}</b></div>` : ''}
    `;
  }

  const logoUrl = getTicketLogoUrl();
  const reportHtml = `
    <div style="text-align: center; margin-bottom: 2px;">
      <img src="${logoUrl}" alt="Logo" style="width: 20mm; height: 20mm; border-radius: 50%; object-fit: cover; margin: 0 auto 3px auto; display: block; filter: contrast(180%) brightness(90%);" />
      <div style="font-weight: 900; font-size: 14px; line-height: 1.2; color: #000000; font-family: Arial, sans-serif;">LAS CAZUELAS DEL CASTOR</div>
      <div style="font-weight: 900; font-size: 12px; margin-top: 2px; color: #000000;">REPORTE GENERAL DE VENTAS</div>
      <div style="font-size: 11.5px; font-weight: 900; color: #000000;">${report.periodLabel}</div>
      <div style="font-size: 11px; color: #000000; font-weight: 800;">Emisión: ${dateStr} ${timeStr}</div>
    </div>
    <div style="border-top: 2px dashed #000000; margin: 4px 0;"></div>
    <div style="font-size: 12.5px; line-height: 1.35; color: #000000; font-family: Arial, sans-serif; font-weight: 800;">
      <div style="display: flex; justify-content: space-between;"><span>Ventas Totales:</span><b style="font-size: 13.5px;">$${(report.totalSales || 0).toFixed(2)}</b></div>
      <div style="display: flex; justify-content: space-between;"><span>Gastos / Egresos:</span><b style="font-size: 13.5px;">-$${(report.totalExpenses || 0).toFixed(2)}</b></div>
      <div style="display: flex; justify-content: space-between; font-weight: 900; border-top: 2px solid #000000; margin-top: 3px; padding-top: 3px; font-size: 14px; color: #000000;"><span>FLUJO NETO:</span><b>$${net.toFixed(2)}</b></div>
      <div style="display: flex; justify-content: space-between; margin-top: 3px;"><span>Transacciones:</span><b>${report.totalTransactions || 0}</b></div>
      ${report.averageTicket !== undefined ? `<div style="display: flex; justify-content: space-between;"><span>Ticket Promedio:</span><b>$${report.averageTicket.toFixed(2)}</b></div>` : ''}
    </div>
    ${breakdownHtml}
    <div style="border-top: 2px dashed #000000; margin: 4px 0;"></div>
    <div style="text-align: center; font-size: 11px; font-weight: 900; color: #000000;">Fin de Reporte de Ventas</div>
  `;

  printReceiptHtml(reportHtml);
}

export interface CashAuditReceiptData {
  type: 'opening' | 'closing' | 'partial';
  timestamp: string;
  userName: string;
  counts: Record<string, number>;
  totalPhysical: number;
  totalSystem: number;
  difference: number;
  notes?: string;
  openingDifference?: number;
  previousClosingAmount?: number | null;
  totalIncomeEntered?: number;
  cashInRegisterExpected?: number;
  cashOpeningIngress?: number;
  cashExpensesEgress?: number;
}

const DENOM_INFO: Record<string, { label: string; val: number }> = {
  "1000": { label: "$1,000", val: 1000 },
  "500": { label: "$500", val: 500 },
  "200": { label: "$200", val: 200 },
  "100": { label: "$100", val: 100 },
  "50": { label: "$50", val: 50 },
  "20_bill": { label: "$20 Billete", val: 20 },
  "20_coin": { label: "$20 Moneda", val: 20 },
  "10": { label: "$10", val: 10 },
  "5": { label: "$5", val: 5 },
  "2": { label: "$2", val: 2 },
  "1": { label: "$1", val: 1 },
  "0.5": { label: "$0.50", val: 0.5 },
};

// Build ESC/POS bytes for 54mm Cash Audit receipt (Apertura / Cierre / Control)
export function build54mmAuditReceiptBytes(audit: CashAuditReceiptData): Uint8Array {
  const ESC = '\x1B';
  const GS = '\x1D';
  const d = new Date(audit.timestamp || Date.now());
  const dateStr = d.toLocaleDateString('es-MX', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const timeStr = d.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });

  const title = audit.type === 'opening' 
    ? "ARQUEO DE APERTURA\n(INICIO DE JORNADA)" 
    : audit.type === 'closing' 
      ? "ARQUEO DE CIERRE\n(FIN DE JORNADA)" 
      : "ARQUEO DE CONTROL PARCIAL";

  let body = "";
  body += "DESGLOSE DE EFECTIVO:\n";
  let countItemsFound = false;

  const sortedKeys = Object.keys(DENOM_INFO).sort((a, b) => DENOM_INFO[b].val - DENOM_INFO[a].val);
  for (const key of sortedKeys) {
    const qty = audit.counts?.[key] || 0;
    if (qty > 0) {
      countItemsFound = true;
      const subtotal = qty * DENOM_INFO[key].val;
      const left = `${DENOM_INFO[key].label} x ${qty}`;
      const right = `$${subtotal.toFixed(2)}`;
      body += format30Columns(left, right);
    }
  }

  if (!countItemsFound) {
    body += "Sin conteo unitario detallado\n";
  }

  body += "------------------------------\n";
  body += format30Columns("TOTAL FISICO:", `$${audit.totalPhysical.toFixed(2)}`);

  if (audit.type === 'opening') {
    if (audit.previousClosingAmount !== null && audit.previousClosingAmount !== undefined) {
      body += format30Columns("Cierre Anterior:", `$${audit.previousClosingAmount.toFixed(2)}`);
      const opDiff = audit.openingDifference !== undefined ? audit.openingDifference : audit.difference;
      body += format30Columns("Diferencia Inicio:", `${opDiff >= 0 ? '+' : ''}$${opDiff.toFixed(2)}`);
      const isOk = Math.abs(opDiff) < 0.01;
      body += isOk ? "ESTADO: APERTURA EXACTA OK\n" : (opDiff < 0 ? "ESTADO: FALTANTE DE INICIO\n" : "ESTADO: SOBRANTE DE INICIO\n");
    } else {
      body += "Apertura sin base previa\n";
    }
  } else if (audit.type === 'closing') {
    const expected = audit.cashInRegisterExpected !== undefined ? audit.cashInRegisterExpected : audit.totalSystem;
    body += format30Columns("Efectivo Esperado:", `$${expected.toFixed(2)}`);
    body += format30Columns("Diferencia:", `${audit.difference >= 0 ? '+' : ''}$${audit.difference.toFixed(2)}`);
    const isOk = Math.abs(audit.difference) < 0.01;
    body += isOk ? "ESTADO: CUADRADO EXACTO OK\n" : (audit.difference < 0 ? `ESTADO: FALTANTE -$${Math.abs(audit.difference).toFixed(2)}\n` : `ESTADO: SOBRANTE +$${audit.difference.toFixed(2)}\n`);

    if (audit.totalIncomeEntered !== undefined) {
      body += "------------------------------\n";
      body += format30Columns("Total Ingresado:", `$${audit.totalIncomeEntered.toFixed(2)}`);
      body += format30Columns("Fondo Apertura:", `+$${(audit.cashOpeningIngress || 0).toFixed(2)}`);
      body += format30Columns("Gastos / Egresos:", `-$${(audit.cashExpensesEgress || 0).toFixed(2)}`);
    }
  } else {
    body += format30Columns("Efectivo Esperado:", `$${audit.totalSystem.toFixed(2)}`);
    body += format30Columns("Diferencia:", `${audit.difference >= 0 ? '+' : ''}$${audit.difference.toFixed(2)}`);
    const isOk = Math.abs(audit.difference) < 0.01;
    body += isOk ? "ESTADO: EFECTIVO OK\n" : (audit.difference < 0 ? "ESTADO: FALTANTE\n" : "ESTADO: SOBRANTE\n");
  }

  if (audit.notes && audit.notes.trim()) {
    body += "------------------------------\n";
    body += `Notas: ${sanitizeText(audit.notes.trim())}\n`;
  }

  body += "\n";
  body += "------------------------------\n";
  body += "     FIRMA DE CONFORMIDAD     \n\n\n";
  body += "______________________________\n";
  body += `${sanitizeText(audit.userName || "Cajero")}\n`;
  body += "Comprobante Oficial de Arqueo\n\n\n";

  const cachedLogo = getCachedRasterLogoSync();
  const textCommands =
    ESC + '\x40' +                      // Init
    ESC + '\x33\x12' +                  // Line spacing
    ESC + '\x61\x01' +                  // Center
    ESC + '\x45\x01' +                  // Bold
    GS + '\x21\x01' +                   // Double height
    "LAS CAZUELAS DEL CASTOR\n" +
    GS + '\x21\x00' +                   // Normal height
    ESC + '\x45\x00' +
    `${title}\n` +
    `Emision: ${dateStr} ${timeStr}\n` +
    `Cajero: ${sanitizeText(audit.userName || "Usuario")}\n` +
    "------------------------------\n" +
    ESC + '\x61\x00' +                  // Left
    body +
    ESC + '\x61\x01';                   // Center

  const textBytes = new TextEncoder().encode(textCommands);

  if (cachedLogo && cachedLogo.length > 0) {
    const initCmd = new TextEncoder().encode(ESC + '\x40' + ESC + '\x61\x01');
    const combined = new Uint8Array(initCmd.length + cachedLogo.length + textBytes.length);
    combined.set(initCmd, 0);
    combined.set(cachedLogo, initCmd.length);
    combined.set(textBytes, initCmd.length + cachedLogo.length);
    return combined;
  }

  return textBytes;
}

// Print 54mm Cash Audit receipt via System Driver
export function print54mmAuditReceiptViaSystem(audit: CashAuditReceiptData): void {
  const d = new Date(audit.timestamp || Date.now());
  const dateStr = d.toLocaleDateString('es-MX', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const timeStr = d.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });

  const title = audit.type === 'opening' 
    ? "ARQUEO DE APERTURA (INICIO)" 
    : audit.type === 'closing' 
      ? "ARQUEO DE CIERRE (FIN DE TURNO)" 
      : "ARQUEO DE CONTROL PARCIAL";

  const sortedKeys = Object.keys(DENOM_INFO).sort((a, b) => DENOM_INFO[b].val - DENOM_INFO[a].val);
  const denominationRows = sortedKeys
    .filter(k => (audit.counts?.[k] || 0) > 0)
    .map(k => {
      const qty = audit.counts[k];
      const subtotal = qty * DENOM_INFO[k].val;
      return `
        <div style="display:flex; justify-content:space-between; font-size:11.5px; font-weight:800; color:#000000; line-height:1.35;">
          <span>${DENOM_INFO[k].label} x ${qty}:</span>
          <b>$${subtotal.toFixed(2)}</b>
        </div>
      `;
    }).join("");

  let comparisonHtml = "";
  if (audit.type === 'opening') {
    const opDiff = audit.openingDifference !== undefined ? audit.openingDifference : audit.difference;
    const isOk = Math.abs(opDiff) < 0.01;
    comparisonHtml = `
      <div style="display:flex; justify-content:space-between; font-size:12px; font-weight:800; color:#000000;">
        <span>Cierre Anterior:</span>
        <b>${audit.previousClosingAmount !== null && audit.previousClosingAmount !== undefined ? `$${audit.previousClosingAmount.toFixed(2)}` : 'N/A'}</b>
      </div>
      <div style="display:flex; justify-content:space-between; font-size:12px; font-weight:800; color:#000000;">
        <span>Diferencia Inicio:</span>
        <b>${opDiff >= 0 ? '+' : ''}$${opDiff.toFixed(2)}</b>
      </div>
      <div style="text-align:center; margin-top:3px; padding:3px; border:1.5px solid #000; font-size:11px; font-weight:900;">
        ${isOk ? 'APERTURA EXACTA OK ✓' : opDiff < 0 ? 'FALTANTE DE APERTURA ⚠' : 'SOBRANTE DE APERTURA ▲'}
      </div>
    `;
  } else if (audit.type === 'closing') {
    const expected = audit.cashInRegisterExpected !== undefined ? audit.cashInRegisterExpected : audit.totalSystem;
    const isOk = Math.abs(audit.difference) < 0.01;
    comparisonHtml = `
      <div style="display:flex; justify-content:space-between; font-size:12px; font-weight:800; color:#000000;">
        <span>Efectivo Esperado:</span>
        <b>$${expected.toFixed(2)}</b>
      </div>
      <div style="display:flex; justify-content:space-between; font-size:12px; font-weight:800; color:#000000;">
        <span>Diferencia:</span>
        <b>${audit.difference >= 0 ? '+' : ''}$${audit.difference.toFixed(2)}</b>
      </div>
      <div style="text-align:center; margin-top:3px; padding:3px; border:1.5px solid #000; font-size:11px; font-weight:900;">
        ${isOk ? 'CUADRADO EXACTO OK ✓' : audit.difference < 0 ? `FALTANTE EN CAJA: -$${Math.abs(audit.difference).toFixed(2)}` : `SOBRANTE EN CAJA: +$${audit.difference.toFixed(2)}`}
      </div>
      ${audit.totalIncomeEntered !== undefined ? `
        <div style="border-top:1px dashed #000; margin:4px 0;"></div>
        <div style="font-size:11px; font-weight:800; color:#000000;">
          <div style="display:flex; justify-content:space-between;"><span>Total Ingresado:</span><b>$${audit.totalIncomeEntered.toFixed(2)}</b></div>
          <div style="display:flex; justify-content:space-between;"><span>Fondo Apertura:</span><b>+$${(audit.cashOpeningIngress || 0).toFixed(2)}</b></div>
          <div style="display:flex; justify-content:space-between;"><span>Gastos / Egresos:</span><b>-$${(audit.cashExpensesEgress || 0).toFixed(2)}</b></div>
        </div>
      ` : ''}
    `;
  } else {
    const isOk = Math.abs(audit.difference) < 0.01;
    comparisonHtml = `
      <div style="display:flex; justify-content:space-between; font-size:12px; font-weight:800; color:#000000;">
        <span>Efectivo Esperado:</span>
        <b>$${audit.totalSystem.toFixed(2)}</b>
      </div>
      <div style="display:flex; justify-content:space-between; font-size:12px; font-weight:800; color:#000000;">
        <span>Diferencia:</span>
        <b>${audit.difference >= 0 ? '+' : ''}$${audit.difference.toFixed(2)}</b>
      </div>
      <div style="text-align:center; margin-top:3px; padding:3px; border:1.5px solid #000; font-size:11px; font-weight:900;">
        ${isOk ? 'CONTROL FÍSICO OK ✓' : audit.difference < 0 ? 'FALTANTE ⚠' : 'SOBRANTE ▲'}
      </div>
    `;
  }

  const logoUrl = getTicketLogoUrl();
  const receiptHtml = `
    <div style="width: 52mm; max-width: 52mm; margin: 0; padding: 0 0.5mm; box-sizing: border-box; font-family: Arial, sans-serif; color: #000000;">
      <div style="text-align: center; margin-bottom: 2px;">
        <img src="${logoUrl}" alt="Logo" style="width: 20mm; height: 20mm; border-radius: 50%; object-fit: cover; margin: 0 auto 3px auto; display: block; filter: contrast(180%) brightness(90%);" />
        <div style="font-weight: 900; font-size: 13.5px; line-height: 1.15; color: #000000;">LAS CAZUELAS DEL CASTOR</div>
        <div style="font-weight: 900; font-size: 11px; margin-top: 2px; text-transform: uppercase; border: 1.5px solid #000000; padding: 2px 4px; display: inline-block;">
          ${title}
        </div>
        <div style="font-size: 11px; color: #000000; font-weight: 800; margin-top: 3px;">Emisión: ${dateStr} ${timeStr}</div>
        <div style="font-size: 11px; color: #000000; font-weight: 800;">Cajero: ${audit.userName || 'Usuario'}</div>
      </div>

      <div style="border-top: 2px dashed #000000; margin: 4px 0;"></div>

      <div style="font-weight: 900; font-size: 11px; margin-bottom: 2px; text-transform: uppercase;">
        DESGLOSE DE EFECTIVO:
      </div>
      ${denominationRows || '<div style="font-size:11px; font-style:italic;">Sin desglose de denominaciones</div>'}

      <div style="border-top: 2px dashed #000000; margin: 4px 0;"></div>

      <div style="display: flex; justify-content: space-between; font-weight: 900; font-size: 14px; border-bottom: 2px solid #000000; padding-bottom: 2px; margin-bottom: 3px;">
        <span>TOTAL FÍSICO:</span>
        <b>$${audit.totalPhysical.toFixed(2)}</b>
      </div>

      ${comparisonHtml}

      ${audit.notes && audit.notes.trim() ? `
        <div style="border-top: 1px dashed #000000; margin: 4px 0;"></div>
        <div style="font-size: 10.5px; font-weight: 800; line-height: 1.25;">
          <b>Notas:</b> ${audit.notes.trim()}
        </div>
      ` : ''}

      <div style="border-top: 2px dashed #000000; margin: 8px 0 4px 0;"></div>
      <div style="text-align: center; margin-top: 10px;">
        <div style="font-size: 10px; font-weight: 900; letter-spacing: 1px;">FIRMA DE CONFORMIDAD</div>
        <div style="border-bottom: 1.5px solid #000000; width: 75%; margin: 25px auto 4px auto;"></div>
        <div style="font-size: 10px; font-weight: 800;">${audit.userName || 'Cajero'}</div>
        <div style="font-size: 9px; font-weight: 700; color: #555555; margin-top: 4px;">Comprobante Oficial de Arqueo</div>
      </div>
    </div>
  `;

  printReceiptHtml(receiptHtml);
}

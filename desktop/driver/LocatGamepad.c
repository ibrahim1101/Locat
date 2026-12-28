#include <ntddk.h>
#include <wdf.h>
#include <hidport.h>
#include <vhf.h>

#define IOCTL_LOCAT_REPORT CTL_CODE(FILE_DEVICE_UNKNOWN, 0x800, METHOD_BUFFERED, FILE_WRITE_DATA)
#define REPORT_SIZE 14
#define REPORT_ID 1

typedef struct {
    VHFHANDLE Hid;
    WDFWAITLOCK Lock;
    WDFTIMER Timer;
    volatile LONG Closing;
    ULONGLONG LastReport;
} DEVICE_CONTEXT;
WDF_DECLARE_CONTEXT_TYPE_WITH_NAME(DEVICE_CONTEXT, GetContext)

DRIVER_INITIALIZE DriverEntry;
EVT_WDF_DRIVER_DEVICE_ADD AddGamepad;
EVT_WDF_OBJECT_CONTEXT_CLEANUP CleanupGamepad;
EVT_WDF_IO_QUEUE_IO_DEVICE_CONTROL ReceiveReport;
EVT_WDF_FILE_CLEANUP ReleaseControls;
EVT_WDF_TIMER Watchdog;

static const UCHAR Descriptor[] = {
    0x05,0x01, 0x09,0x05, 0xA1,0x01, 0x85,REPORT_ID,
    0x05,0x09, 0x19,0x01, 0x29,0x10, 0x15,0x00, 0x25,0x01,
    0x75,0x01, 0x95,0x10, 0x81,0x02,
    0x05,0x01, 0x09,0x30, 0x09,0x31, 0x09,0x33, 0x09,0x34,
    0x16,0x01,0x80, 0x26,0xFF,0x7F, 0x75,0x10, 0x95,0x04, 0x81,0x02,
    0x09,0x32, 0x09,0x35, 0x15,0x00, 0x26,0xFF,0x00,
    0x75,0x08, 0x95,0x02, 0x81,0x02,
    0x09,0x39, 0x15,0x00, 0x25,0x07, 0x35,0x00, 0x46,0x3B,0x01,
    0x65,0x14, 0x75,0x04, 0x95,0x01, 0x81,0x42,
    0x65,0x00, 0x75,0x04, 0x95,0x01, 0x81,0x03, 0xC0
};
static NTSTATUS Submit(DEVICE_CONTEXT *context, UCHAR *report) {
    HID_XFER_PACKET packet = { report, REPORT_SIZE, REPORT_ID };
    return VhfReadReportSubmit(context->Hid, &packet);
}
static VOID Neutral(DEVICE_CONTEXT *context) {
    UCHAR report[REPORT_SIZE] = {REPORT_ID};
    report[REPORT_SIZE - 1] = 8;
    if (context->Hid && NT_SUCCESS(Submit(context, report))) context->LastReport = 0;
}
NTSTATUS DriverEntry(PDRIVER_OBJECT driver, PUNICODE_STRING registry) {
    WDF_DRIVER_CONFIG config;
    WDF_DRIVER_CONFIG_INIT(&config, AddGamepad);
    return WdfDriverCreate(driver, registry, WDF_NO_OBJECT_ATTRIBUTES, &config, WDF_NO_HANDLE);
}
NTSTATUS AddGamepad(WDFDRIVER driver, PWDFDEVICE_INIT init) {
    WDFDEVICE device;
    WDF_OBJECT_ATTRIBUTES attributes, children;
    WDF_IO_QUEUE_CONFIG queue;
    WDF_FILEOBJECT_CONFIG files;
    WDF_TIMER_CONFIG timerConfig;
    WDFTIMER timer;
    VHF_CONFIG vhf;
    NTSTATUS status;
    DECLARE_CONST_UNICODE_STRING(link, L"\\DosDevices\\LocatGamepad");
    UNREFERENCED_PARAMETER(driver);

    WdfDeviceInitSetExclusive(init, TRUE);
    WDF_FILEOBJECT_CONFIG_INIT(&files, WDF_NO_EVENT_CALLBACK, WDF_NO_EVENT_CALLBACK, ReleaseControls);
    WdfDeviceInitSetFileObjectConfig(init, &files, WDF_NO_OBJECT_ATTRIBUTES);
    WDF_OBJECT_ATTRIBUTES_INIT_CONTEXT_TYPE(&attributes, DEVICE_CONTEXT);
    attributes.ExecutionLevel = WdfExecutionLevelPassive;
    attributes.EvtCleanupCallback = CleanupGamepad;
    status = WdfDeviceCreate(&init, &attributes, &device);
    if (!NT_SUCCESS(status)) return status;
    DEVICE_CONTEXT *context = GetContext(device);
    WDF_OBJECT_ATTRIBUTES_INIT(&children);
    children.ParentObject = device;
    status = WdfWaitLockCreate(&children, &context->Lock);
    if (!NT_SUCCESS(status)) return status;

    VHF_CONFIG_INIT(&vhf, WdfDeviceWdmGetDeviceObject(device), sizeof(Descriptor), (PUCHAR)Descriptor);
    status = VhfCreate(&vhf, &context->Hid);
    if (!NT_SUCCESS(status)) return status;
    status = VhfStart(context->Hid);
    if (!NT_SUCCESS(status)) return status;

    WDF_IO_QUEUE_CONFIG_INIT_DEFAULT_QUEUE(&queue, WdfIoQueueDispatchSequential);
    queue.EvtIoDeviceControl = ReceiveReport;
    status = WdfIoQueueCreate(device, &queue, WDF_NO_OBJECT_ATTRIBUTES, WDF_NO_HANDLE);
    if (!NT_SUCCESS(status)) return status;
    WDF_TIMER_CONFIG_INIT(&timerConfig, Watchdog);
    timerConfig.AutomaticSerialization = FALSE;
    children.ExecutionLevel = WdfExecutionLevelPassive;
    status = WdfTimerCreate(&timerConfig, &children, &timer);
    if (!NT_SUCCESS(status)) return status;
    context->Timer = timer;
    WdfTimerStart(timer, WDF_REL_TIMEOUT_IN_MS(100));
    return WdfDeviceCreateSymbolicLink(device, &link);
}
VOID CleanupGamepad(WDFOBJECT object) {
    DEVICE_CONTEXT *context = GetContext((WDFDEVICE)object);
    InterlockedExchange(&context->Closing, 1);
    if (context->Timer) WdfTimerStop(context->Timer, TRUE);
    if (context->Hid) {
        VhfDelete(context->Hid, TRUE);
        context->Hid = NULL;
    }
}
VOID ReleaseControls(WDFFILEOBJECT file) {
    DEVICE_CONTEXT *context = GetContext(WdfFileObjectGetDevice(file));
    WdfWaitLockAcquire(context->Lock, NULL);
    Neutral(context);
    WdfWaitLockRelease(context->Lock);
}
VOID Watchdog(WDFTIMER timer) {
    DEVICE_CONTEXT *context = GetContext((WDFDEVICE)WdfTimerGetParentObject(timer));
    WdfWaitLockAcquire(context->Lock, NULL);
    if (context->LastReport && KeQueryInterruptTime() - context->LastReport > 7500000) Neutral(context);
    WdfWaitLockRelease(context->Lock);
    if (!InterlockedCompareExchange(&context->Closing, 0, 0)) WdfTimerStart(timer, WDF_REL_TIMEOUT_IN_MS(100));
}
VOID ReceiveReport(WDFQUEUE queue, WDFREQUEST request, size_t output, size_t input, ULONG code) {
    DEVICE_CONTEXT *context = GetContext(WdfIoQueueGetDevice(queue));
    UCHAR *report;
    NTSTATUS status = STATUS_INVALID_PARAMETER;
    if (code == IOCTL_LOCAT_REPORT && input == REPORT_SIZE && output == 0) {
        status = WdfRequestRetrieveInputBuffer(request, REPORT_SIZE, (PVOID *)&report, NULL);
        if (NT_SUCCESS(status)) {
            if (report[0] != REPORT_ID || report[REPORT_SIZE - 1] > 8) {
                status = STATUS_INVALID_PARAMETER;
            } else {
                WdfWaitLockAcquire(context->Lock, NULL);
                status = Submit(context, report);
                if (NT_SUCCESS(status)) context->LastReport = KeQueryInterruptTime();
                WdfWaitLockRelease(context->Lock);
            }
        }
    }
    WdfRequestComplete(request, status);
}

/*
 * procctl – tiny process control helper for "Videokonverter (5 V7)".
 *
 *   procctl suspend    <pid> [pid...]   pause a running conversion (NtSuspendProcess)
 *   procctl resume     <pid> [pid...]   continue it (NtResumeProcess)
 *   procctl nothrottle <pid> [pid...]   opt the process out of Windows 11 EcoQoS /
 *                                       power throttling so background conversions
 *                                       keep full speed when the window is hidden
 *   procctl priority   <idle|below|normal|above|high> <pid> [pid...]
 */
#ifndef _WIN32_WINNT
#define _WIN32_WINNT 0x0A00
#endif
#include <windows.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef LONG(NTAPI *NtProcFn)(HANDLE);

typedef struct {
    ULONG Version;
    ULONG ControlMask;
    ULONG StateMask;
} VK_POWER_THROTTLING_STATE;

typedef BOOL(WINAPI *SetProcInfoFn)(HANDLE, int, LPVOID, DWORD);

#define VK_ProcessPowerThrottling 4
#define VK_THROTTLE_EXECUTION_SPEED 0x1
#define VK_THROTTLE_IGNORE_TIMER_RES 0x4

static int doSuspend(DWORD pid, int resume)
{
    static NtProcFn fnSuspend = NULL, fnResume = NULL;
    if (!fnSuspend) {
        HMODULE nt = GetModuleHandleA("ntdll.dll");
        fnSuspend = (NtProcFn)(void *)GetProcAddress(nt, "NtSuspendProcess");
        fnResume = (NtProcFn)(void *)GetProcAddress(nt, "NtResumeProcess");
    }
    if (!fnSuspend || !fnResume) return 10;
    HANDLE h = OpenProcess(PROCESS_SUSPEND_RESUME, FALSE, pid);
    if (!h) return 11;
    LONG st = resume ? fnResume(h) : fnSuspend(h);
    CloseHandle(h);
    return st == 0 ? 0 : 12;
}

static int doNoThrottle(DWORD pid)
{
    SetProcInfoFn fn = (SetProcInfoFn)(void *)GetProcAddress(GetModuleHandleA("kernel32.dll"), "SetProcessInformation");
    if (!fn) return 20;
    HANDLE h = OpenProcess(PROCESS_SET_INFORMATION, FALSE, pid);
    if (!h) return 21;
    VK_POWER_THROTTLING_STATE s;
    s.Version = 1;
    s.ControlMask = VK_THROTTLE_EXECUTION_SPEED | VK_THROTTLE_IGNORE_TIMER_RES;
    s.StateMask = 0; /* 0 = never throttle */
    BOOL ok = fn(h, VK_ProcessPowerThrottling, &s, sizeof(s));
    if (!ok) {
        s.ControlMask = VK_THROTTLE_EXECUTION_SPEED; /* older Windows builds */
        ok = fn(h, VK_ProcessPowerThrottling, &s, sizeof(s));
    }
    CloseHandle(h);
    return ok ? 0 : 22;
}

static int doPriority(DWORD pid, const char *lvl)
{
    DWORD cls = NORMAL_PRIORITY_CLASS;
    if (!strcmp(lvl, "idle")) cls = IDLE_PRIORITY_CLASS;
    else if (!strcmp(lvl, "below")) cls = BELOW_NORMAL_PRIORITY_CLASS;
    else if (!strcmp(lvl, "above")) cls = ABOVE_NORMAL_PRIORITY_CLASS;
    else if (!strcmp(lvl, "high")) cls = HIGH_PRIORITY_CLASS;
    HANDLE h = OpenProcess(PROCESS_SET_INFORMATION, FALSE, pid);
    if (!h) return 31;
    BOOL ok = SetPriorityClass(h, cls);
    CloseHandle(h);
    return ok ? 0 : 32;
}

int main(int argc, char **argv)
{
    if (argc < 3) {
        fprintf(stderr, "usage: procctl suspend|resume|nothrottle <pid...> | priority <level> <pid...>\n");
        return 1;
    }
    const char *cmd = argv[1];
    int first = 2, rc = 0;
    const char *lvl = NULL;
    if (!strcmp(cmd, "priority")) {
        lvl = argv[2];
        first = 3;
    }
    for (int i = first; i < argc; i++) {
        DWORD pid = (DWORD)strtoul(argv[i], NULL, 10);
        int r;
        if (!strcmp(cmd, "suspend")) r = doSuspend(pid, 0);
        else if (!strcmp(cmd, "resume")) r = doSuspend(pid, 1);
        else if (!strcmp(cmd, "nothrottle")) r = doNoThrottle(pid);
        else if (lvl) r = doPriority(pid, lvl);
        else { fprintf(stderr, "procctl: unknown command %s\n", cmd); return 1; }
        if (r) {
            fprintf(stderr, "procctl: %s %lu failed (%d, err %lu)\n", cmd, (unsigned long)pid, r, GetLastError());
            rc = r;
        }
    }
    return rc;
}

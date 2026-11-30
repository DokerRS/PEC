#pragma once

// ============================================================================
// PEC-App Mockup grayscale theme engine.
// The mockup palette is the ONLY style in the app; legacy palettes,
// light mode and App Studio color presets were physically removed.
// ============================================================================

#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>

#if __has_include("imgui.h")
#include "imgui.h"
#elif __has_include("imgui/imgui.h")
#include "imgui/imgui.h"
#else
#include "imgui.h"
#endif

#if defined(_WIN32)
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#endif

extern "C" {
#include "profile/profile.h"
}

namespace PecTheme {
    // ------------------------------------------------------------------------
    // Dynamic Theme Color Tokens (Updated by ApplyProfileTheme)
    // ------------------------------------------------------------------------
    inline ImVec4 CanvasBg       = ImVec4(0.043f, 0.067f, 0.125f, 1.000f); // Deep Canvas
    inline ImVec4 CardBg         = ImVec4(0.075f, 0.114f, 0.212f, 1.000f); // Elevated Card/Panel
    inline ImVec4 CardBgHover    = ImVec4(0.094f, 0.141f, 0.255f, 1.000f);
    inline ImVec4 FrameBg        = ImVec4(0.118f, 0.161f, 0.231f, 1.000f); // Inputs / Checkboxes
    inline ImVec4 FrameBgHover   = ImVec4(0.150f, 0.205f, 0.295f, 1.000f);
    inline ImVec4 FrameBgActive  = ImVec4(0.180f, 0.245f, 0.350f, 1.000f);

    inline ImVec4 PrimaryAccent  = ImVec4(0.008f, 0.518f, 0.780f, 1.000f); // Primary accent
    inline ImVec4 HoverAccent    = ImVec4(0.220f, 0.741f, 0.973f, 1.000f); // Hover highlight
    inline ImVec4 ActiveAccent   = ImVec4(0.055f, 0.647f, 0.914f, 1.000f); // Active / Focused

    inline ImVec4 BorderColor    = ImVec4(0.118f, 0.161f, 0.231f, 1.000f);
    inline ImVec4 BorderLight    = ImVec4(0.200f, 0.260f, 0.360f, 0.600f);

    inline ImVec4 TextPrimary    = ImVec4(0.973f, 0.980f, 0.988f, 1.000f);
    inline ImVec4 TextSecondary  = ImVec4(0.580f, 0.639f, 0.722f, 1.000f);
    inline ImVec4 TextMuted      = TextSecondary;
    inline ImVec4 TextDisabled   = ImVec4(0.380f, 0.430f, 0.500f, 1.000f);

    inline ImVec4 SuccessColor   = ImVec4(0.063f, 0.725f, 0.506f, 1.000f); // #10B981
    inline ImVec4 SuccessDirect  = SuccessColor;
    inline ImVec4 WarningColor   = ImVec4(0.961f, 0.620f, 0.043f, 1.000f); // #F59E0B
    inline ImVec4 WarningAlert   = WarningColor;
    inline ImVec4 DangerColor    = ImVec4(0.937f, 0.267f, 0.267f, 1.000f); // #EF4444
    inline ImVec4 DangerRed      = DangerColor;

}

// ----------------------------------------------------------------------------
// ApplyProfileTheme: Read PBProfile theme settings and configure ImGui style
// ----------------------------------------------------------------------------
inline void ApplyProfileTheme(const PBProfile* prof, ImGuiStyle* dst = nullptr)
{
    ImGuiStyle& style = dst ? *dst : ImGui::GetStyle();

    std::string layout = "console";
    if (prof && prof->theme.hasTheme) {
        char lBuf[32] = {0};
        WideCharToMultiByte(CP_UTF8, 0, prof->theme.layout, -1, lBuf, sizeof(lBuf), NULL, NULL);
        if (lBuf[0]) layout = lBuf;
    }

    // MOCKUP-UI-7: the legacy light palettes, App Studio color presets and
    // server-pushed custom RGB overrides are physically deleted. The three
    // user mockups are strict grayscale and are the ONLY style in the app:
    // canvas #1A1A1A, cards #2E2E2E, inset rows/inputs #242424, pill bar
    // #222222, active-pill highlight #3A3A3A, white text #F3F3F3, faint gray
    // sublabels #B2B7CB — and NO green/blue chrome anywhere (only errors
    // keep red). Theme preset/mode from the profile are ignored; the layout
    // metric below is still honored.
    PecTheme::CanvasBg      = ImVec4(0.102f, 0.102f, 0.102f, 1.0f); // #1A1A1A
    PecTheme::CardBg        = ImVec4(0.180f, 0.180f, 0.180f, 1.0f); // #2E2E2E
    PecTheme::CardBgHover   = ImVec4(0.227f, 0.227f, 0.227f, 1.0f); // #3A3A3A
    PecTheme::FrameBg       = ImVec4(0.141f, 0.141f, 0.141f, 1.0f); // #242424
    PecTheme::FrameBgHover  = ImVec4(0.227f, 0.227f, 0.227f, 1.0f); // #3A3A3A
    PecTheme::FrameBgActive = ImVec4(0.290f, 0.290f, 0.290f, 1.0f); // #4A4A4A
    PecTheme::BorderColor   = ImVec4(1.000f, 1.000f, 1.000f, 0.100f);
    PecTheme::BorderLight   = ImVec4(1.000f, 1.000f, 1.000f, 0.055f);
    PecTheme::TextPrimary   = ImVec4(0.953f, 0.953f, 0.953f, 1.0f); // #F3F3F3
    PecTheme::TextSecondary = ImVec4(0.698f, 0.718f, 0.796f, 1.0f); // #B2B7CB
    PecTheme::TextMuted     = PecTheme::TextSecondary;
    PecTheme::TextDisabled  = ImVec4(0.541f, 0.557f, 0.624f, 1.0f); // #8A8E9F
    PecTheme::SuccessColor  = ImVec4(0.910f, 0.910f, 0.910f, 1.0f); // #E8E8E8
    PecTheme::SuccessDirect = PecTheme::SuccessColor;
    // Mockups are grayscale — the accent is white-gray, not green or blue.
    PecTheme::PrimaryAccent = ImVec4(0.910f, 0.910f, 0.910f, 1.0f); // #E8E8E8
    PecTheme::HoverAccent   = ImVec4(1.000f, 1.000f, 1.000f, 1.0f); // #FFFFFF
    PecTheme::ActiveAccent  = ImVec4(0.788f, 0.788f, 0.788f, 1.0f); // #C9C9C9

    // Apply colors to Dear ImGui
    ImVec4* colors = style.Colors;
    colors[ImGuiCol_Text]                  = PecTheme::TextPrimary;
    colors[ImGuiCol_TextDisabled]          = PecTheme::TextDisabled;
    colors[ImGuiCol_WindowBg]              = PecTheme::CanvasBg;
    colors[ImGuiCol_ChildBg]               = PecTheme::CardBg;
    colors[ImGuiCol_PopupBg]               = PecTheme::CardBg;
    colors[ImGuiCol_Border]                = PecTheme::BorderColor;
    colors[ImGuiCol_BorderShadow]          = ImVec4(0, 0, 0, 0);

    colors[ImGuiCol_FrameBg]               = PecTheme::FrameBg;
    colors[ImGuiCol_FrameBgHovered]        = PecTheme::FrameBgHover;
    colors[ImGuiCol_FrameBgActive]         = PecTheme::FrameBgActive;

    colors[ImGuiCol_TitleBg]               = PecTheme::CanvasBg;
    colors[ImGuiCol_TitleBgActive]         = PecTheme::CardBg;
    colors[ImGuiCol_TitleBgCollapsed]      = PecTheme::CanvasBg;
    colors[ImGuiCol_MenuBarBg]             = PecTheme::CanvasBg;

    colors[ImGuiCol_ScrollbarBg]           = PecTheme::CanvasBg;
    colors[ImGuiCol_ScrollbarGrab]         = PecTheme::FrameBg;
    colors[ImGuiCol_ScrollbarGrabHovered]  = PecTheme::HoverAccent;
    colors[ImGuiCol_ScrollbarGrabActive]   = PecTheme::ActiveAccent;

    colors[ImGuiCol_CheckMark]             = PecTheme::ActiveAccent;
    colors[ImGuiCol_SliderGrab]            = PecTheme::PrimaryAccent;
    colors[ImGuiCol_SliderGrabActive]      = PecTheme::ActiveAccent;

    // Buttons: elevated card/frame background with subtle borders.
    colors[ImGuiCol_Button]            = PecTheme::FrameBg;
    colors[ImGuiCol_ButtonHovered]     = PecTheme::FrameBgHover;
    colors[ImGuiCol_ButtonActive]      = PecTheme::FrameBgActive;

    colors[ImGuiCol_Header]                = ImVec4(PecTheme::CardBg.x, PecTheme::CardBg.y, PecTheme::CardBg.z, 0.8f);
    colors[ImGuiCol_HeaderHovered]         = ImVec4(PecTheme::PrimaryAccent.x, PecTheme::PrimaryAccent.y, PecTheme::PrimaryAccent.z, 0.35f);
    colors[ImGuiCol_HeaderActive]          = ImVec4(PecTheme::PrimaryAccent.x, PecTheme::PrimaryAccent.y, PecTheme::PrimaryAccent.z, 0.60f);

    colors[ImGuiCol_Separator]             = PecTheme::BorderColor;
    colors[ImGuiCol_SeparatorHovered]      = PecTheme::HoverAccent;
    colors[ImGuiCol_SeparatorActive]       = PecTheme::ActiveAccent;

    // Tabs: Active tab is seamless elevated card with prominent accent line; inactive tabs blend with canvas
    colors[ImGuiCol_Tab]                   = PecTheme::CanvasBg;
    colors[ImGuiCol_TabHovered]            = PecTheme::CardBgHover;
    colors[ImGuiCol_TabSelected]           = PecTheme::CardBg;
    colors[ImGuiCol_TabSelectedOverline]   = PecTheme::PrimaryAccent;
    colors[ImGuiCol_TabDimmed]             = PecTheme::CanvasBg;
    colors[ImGuiCol_TabDimmedSelected]     = PecTheme::CardBg;
    colors[ImGuiCol_TabDimmedSelectedOverline] = PecTheme::ActiveAccent;

    colors[ImGuiCol_TableHeaderBg]         = PecTheme::FrameBg;
    colors[ImGuiCol_TableBorderStrong]     = PecTheme::BorderColor;
    colors[ImGuiCol_TableBorderLight]      = PecTheme::BorderLight;
    colors[ImGuiCol_TableRowBg]            = ImVec4(0, 0, 0, 0);
    colors[ImGuiCol_TableRowBgAlt]         = ImVec4(1, 1, 1, 0.02f);

    // Layout Metrics (Console/Terminal geometry)
    if (layout == "terminal" || layout == "sharp") {
        style.WindowRounding    = 0.0f;
        style.ChildRounding     = 0.0f;
        style.FrameRounding     = 0.0f;
        style.PopupRounding     = 0.0f;
        style.TabRounding       = 0.0f;
        style.ScrollbarRounding = 0.0f;
        style.GrabRounding      = 0.0f;
    } else {
        style.WindowRounding    = 8.0f;
        style.ChildRounding     = 6.0f;
        style.FrameRounding     = 6.0f;
        style.PopupRounding     = 6.0f;
        style.TabRounding       = 6.0f;
        style.ScrollbarRounding = 4.0f;
        style.GrabRounding      = 4.0f;
    }

    style.WindowBorderSize  = 1.0f;
    style.ChildBorderSize   = 1.0f;
    style.PopupBorderSize   = 1.0f;
    style.FrameBorderSize   = 1.0f;
    style.TabBorderSize     = 0.0f;
    style.TabBarBorderSize  = 1.0f;

    style.WindowPadding     = ImVec2(16.0f, 16.0f);
    style.FramePadding      = ImVec2(10.0f, 6.0f);
    style.ItemSpacing       = ImVec2(8.0f, 8.0f);
    style.ItemInnerSpacing  = ImVec2(6.0f, 6.0f);
    style.CellPadding       = ImVec2(8.0f, 6.0f);
    style.ScrollbarSize     = 12.0f;
    style.GrabMinSize       = 10.0f;
}

inline void SetupCyberBlueTheme(ImGuiStyle* dst = nullptr)
{
    ApplyProfileTheme(nullptr, dst);
}

// ----------------------------------------------------------------------------
// Glyph Ranges & Font Loading
// ----------------------------------------------------------------------------
inline const ImWchar* GetCyberBlueGlyphRanges()
{
    static const ImWchar ranges[] = {
        0x0020, 0x00FF, // Basic Latin + Latin Supplement
        0x0400, 0x052F, // Cyrillic + Cyrillic Supplement
        0x2000, 0x206F, // General Punctuation
        0x2100, 0x214F, // Letterlike Symbols
        0x2190, 0x21FF, // Arrows
        0x2200, 0x22FF, // Mathematical Operators
        0x2300, 0x23FF, // Miscellaneous Technical
        0x25A0, 0x25FF, // Geometric Shapes
        0x2700, 0x27BF, // Dingbats
        0x2DE0, 0x2DFF, // Cyrillic Extended-A
        0xA640, 0xA69F, // Cyrillic Extended-B
        0x4E00, 0x9FFF, // CJK Unified Ideographs (Chinese/Japanese/Korean)
        0,
    };
    return ranges;
}

inline ImFont* LoadCyberBlueFont(ImGuiIO& io, float size_pixels = 16.0f)
{
    ImFontConfig config;
    config.OversampleH = 2;
    config.OversampleV = 2;

    const ImWchar* glyph_ranges = GetCyberBlueGlyphRanges();

    char fonts_dir[512] = {0};
#if defined(_WIN32)
    char win_dir[MAX_PATH] = {0};
    if (GetWindowsDirectoryA(win_dir, MAX_PATH) > 0) {
        snprintf(fonts_dir, sizeof(fonts_dir), "%s\\Fonts", win_dir);
    }
#endif
    if (fonts_dir[0] == '\0') {
        const char* env_windir = getenv("WINDIR");
        if (!env_windir) env_windir = getenv("SystemRoot");
        if (env_windir && env_windir[0] != '\0') {
            snprintf(fonts_dir, sizeof(fonts_dir), "%s\\Fonts", env_windir);
        } else {
            snprintf(fonts_dir, sizeof(fonts_dir), "C:\\Windows\\Fonts");
        }
    }

    const char* font_names[] = {
        "msyh.ttc",
        "segoeui.ttf",
        "tahoma.ttf",
        "arial.ttf"
    };

    char full_path[1024];
    for (const char* name : font_names) {
        snprintf(full_path, sizeof(full_path), "%s\\%s", fonts_dir, name);

        FILE* f = nullptr;
#if defined(_MSC_VER) && _MSC_VER >= 1400
        if (fopen_s(&f, full_path, "rb") == 0 && f) {
            fclose(f);
            return io.Fonts->AddFontFromFileTTF(full_path, size_pixels, &config, glyph_ranges);
        }
#else
        f = fopen(full_path, "rb");
        if (f) {
            fclose(f);
            return io.Fonts->AddFontFromFileTTF(full_path, size_pixels, &config, glyph_ranges);
        }
#endif
    }

    return io.Fonts->AddFontDefault();
}

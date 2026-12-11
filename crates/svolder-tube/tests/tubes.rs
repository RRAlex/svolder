// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! The tube types: each fit against the datasheet rows it was made from, the constants' sanity,
//! and the choice table.

use svolder_tube::tubes::{CHOICES, Fit, TubeChoice, TubeType, plate_current};

const DATA: &str = include_str!("../data/tubes.toml");

const ALL: [(TubeType, &str); 11] = [
    (TubeType::T6N1P, "6N1P"),
    (TubeType::T6N6P, "6N6P"),
    (TubeType::T6922, "6922"),
    (TubeType::T12AU7, "12AU7"),
    (TubeType::T6080, "6080"),
    (TubeType::T6SN7, "6SN7"),
    (TubeType::T300B, "300B"),
    (TubeType::T2A3, "2A3"),
    (TubeType::EL34T, "EL34T"),
    (TubeType::KT88T, "KT88T"),
    (TubeType::T6AS7, "6AS7"),
];

#[derive(Debug, Default, Clone)]
struct Row {
    ty: String,
    src: String,
    va: f64,
    vg: f64,
    ia: f64,
    mu: Option<f64>,
    rp: Option<f64>,
    gm: Option<f64>,
}

#[derive(Debug, Default, Clone)]
struct Head {
    ty: String,
    mu_sheet: f64,
}

/// The data file's `[[tube]]` and `[[row]]` tables: `key = value` lines, strings in quotes.
fn parse() -> (Vec<Head>, Vec<Row>) {
    let mut heads = Vec::new();
    let mut rows = Vec::new();
    let mut table = "";
    let mut head = Head::default();
    let mut row = Row::default();
    let mut flush = |table: &str, head: &mut Head, row: &mut Row| match table {
        "tube" => heads.push(std::mem::take(head)),
        "row" => rows.push(std::mem::take(row)),
        _ => {}
    };
    for line in DATA.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        if line == "[[tube]]" || line == "[[row]]" {
            flush(table, &mut head, &mut row);
            table = if line == "[[tube]]" { "tube" } else { "row" };
            continue;
        }
        let (key, value) = line.split_once('=').expect("key = value");
        let (key, value) = (key.trim(), value.trim().trim_matches('"'));
        let num = || value.parse::<f64>().expect("a number");
        match (table, key) {
            ("tube", "type") => head.ty = value.to_string(),
            ("tube", "mu_sheet") => head.mu_sheet = num(),
            ("tube", "va_nom" | "vg_nom") => {}
            ("row", "type") => row.ty = value.to_string(),
            ("row", "src") => row.src = value.to_string(),
            ("row", "va") => row.va = num(),
            ("row", "vg") => row.vg = num(),
            ("row", "ia") => row.ia = num(),
            ("row", "mu") => row.mu = Some(num()),
            ("row", "rp") => row.rp = Some(num()),
            ("row", "gm") => row.gm = Some(num()),
            _ => panic!("unknown key {key} in table {table}"),
        }
    }
    flush(table, &mut head, &mut row);
    (heads, rows)
}

/// The fit's plate current in mA.
fn ia(fit: &Fit, va: f64, vg: f64) -> f64 {
    1000.0 * f64::from(plate_current(fit, va as f32, vg as f32))
}

/// The fitter's error measure, evaluated on the shipped f32 model: the root mean square, in
/// percent, of the dimensionless residuals of Ia (scaled by the row's current plus 5 % of the
/// type's largest), rp, gm and mu (the ratio of the two slopes) at every row that gives them.
fn rms_pct(fit: &Fit, rows: &[Row]) -> f64 {
    let ia_max = rows.iter().map(|r| r.ia).fold(0.0, f64::max);
    let (mut sum, mut n) = (0.0, 0);
    for r in rows {
        let r_ia = (ia(fit, r.va, r.vg) - r.ia) / (r.ia + 0.05 * ia_max);
        sum += r_ia * r_ia;
        n += 1;
        if let Some(rp) = r.rp {
            let h = 0.1;
            let slope = (ia(fit, r.va + h, r.vg) - ia(fit, r.va - h, r.vg)) / (2.0 * h);
            let e = (1000.0 / slope - rp) / rp;
            sum += e * e;
            n += 1;
        }
        if let Some(gm) = r.gm {
            let h = 0.02;
            let slope = (ia(fit, r.va, r.vg + h) - ia(fit, r.va, r.vg - h)) / (2.0 * h);
            let e = (slope - gm) / gm;
            sum += e * e;
            n += 1;
        }
        if let Some(mu) = r.mu {
            let by_grid = (ia(fit, r.va, r.vg + 0.02) - ia(fit, r.va, r.vg - 0.02)) / 0.04;
            let by_plate = (ia(fit, r.va + 0.1, r.vg) - ia(fit, r.va - 0.1, r.vg)) / 0.2;
            let e = (by_grid / by_plate - mu) / mu;
            sum += e * e;
            n += 1;
        }
    }
    100.0 * (sum / f64::from(n)).sqrt()
}

fn rows_of(rows: &[Row], name: &str) -> Vec<Row> {
    rows.iter()
        .filter(|r| r.ty == name)
        .cloned()
        .collect::<Vec<_>>()
}

#[test]
fn every_type_has_rows_spread_over_its_range_and_each_row_names_its_source() {
    let (heads, rows) = parse();
    assert_eq!(heads.len(), ALL.len());
    for (_, name) in ALL {
        let mine = rows_of(&rows, name);
        assert!(mine.len() >= 3, "{name}: {} rows", mine.len());
        assert!(heads.iter().any(|h| h.ty == name), "{name}: no header");
        let vgs: std::collections::BTreeSet<i64> =
            mine.iter().map(|r| (r.vg * 100.0) as i64).collect();
        assert!(vgs.len() >= 3, "{name}: grid voltages {vgs:?}");
        for r in &mine {
            assert!(
                r.src == "typical operation" || r.src == "plate curve",
                "{name}: source {:?}",
                r.src
            );
            assert!(r.va > 0.0 && r.vg <= 0.0 && r.ia > 0.0, "{name}: {r:?}");
        }
    }
}

#[test]
fn each_fit_stays_within_its_recorded_error_at_its_rows() {
    let (_, rows) = parse();
    for (ty, name) in ALL {
        let fit = ty.fit();
        let mine = rows_of(&rows, name);
        let got = rms_pct(fit, &mine);
        let recorded = f64::from(fit.rms_err_pct);
        assert!(
            recorded > 0.0 && recorded < 25.0,
            "{name}: recorded {recorded}"
        );
        // The f32 model and the fitter's f64 model agree to rounding.
        assert!(
            (got - recorded).abs() <= 0.02 * recorded + 0.05,
            "{name}: recorded {recorded}, measured {got}"
        );
    }
}

/// The amplification factor the fit gives at the nominal point: how far the plate voltage has to
/// move to undo a grid step, the sheets' own definition.
fn local_mu(f: &Fit) -> f64 {
    let (va, vg) = (f64::from(f.va_nom), f64::from(f.vg_nom));
    let by_grid = (ia(f, va, vg + 0.02) - ia(f, va, vg - 0.02)) / 0.04;
    let by_plate = (ia(f, va + 0.1, vg) - ia(f, va - 0.1, vg)) / 0.2;
    by_grid / by_plate
}

/// Types whose fit misses the 10 % bound, and why: the 6N6P sheet's own plate curves give an
/// amplification factor of about 17 (the plate-voltage step per volt of grid, 34 V per 2 V at
/// 30 mA), while its electrical table says 22 (18 to 26 accepted); the fit follows the curves and
/// the typical row together. Its own table is inconsistent too: 11.2 mA/V times 1.8 kohm is 20.2,
/// not 22. The list is checked both ways, so it cannot go stale.
const MISSES_THE_BOUND: [&str; 1] = ["6N6P"];

#[test]
fn mu_at_the_nominal_point_is_within_ten_percent_of_the_sheets() {
    let (heads, _) = parse();
    for (ty, name) in ALL {
        let sheet = heads.iter().find(|h| h.ty == name).unwrap().mu_sheet;
        let mu = local_mu(ty.fit());
        let within = (mu - sheet).abs() <= 0.10 * sheet;
        if MISSES_THE_BOUND.contains(&name) {
            assert!(
                !within,
                "{name} is listed as a miss but is within: {mu} vs {sheet}"
            );
        } else {
            assert!(
                within,
                "{name}: sheet mu {sheet}, fit mu at the nominal point {mu}"
            );
        }
    }
}

#[test]
fn every_parameter_is_positive_and_the_nominal_point_is_inside_the_sheets_signs() {
    for (ty, name) in ALL {
        let f = ty.fit();
        for (what, v) in [
            ("mu", f.mu),
            ("ex", f.ex),
            ("kg1", f.kg1),
            ("kp", f.kp),
            ("kvb", f.kvb),
        ] {
            assert!(v.is_finite() && v > 0.0, "{name}: {what} = {v}");
        }
        assert!(f.va_nom > 0.0 && f.vg_nom < 0.0, "{name}: nominal point");
        assert!(f.ex > 1.0 && f.ex < 2.5, "{name}: ex {}", f.ex);
    }
}

#[test]
fn plate_current_is_finite_and_not_negative_over_the_working_range() {
    for (ty, name) in ALL {
        let f = ty.fit();
        for i in 0..=60 {
            let va = f.va_nom * 1.5 * i as f32 / 60.0;
            for j in 0..=40 {
                let vg = -2.0 * f.vg_nom.abs() * j as f32 / 40.0;
                let i_a = plate_current(f, va, vg);
                assert!(
                    i_a.is_finite() && i_a >= 0.0,
                    "{name}: Ia({va}, {vg}) = {i_a}"
                );
            }
        }
    }
}

#[test]
fn plate_current_rises_with_the_plate_and_falls_with_a_more_negative_grid() {
    for (ty, name) in ALL {
        let f = ty.fit();
        let vmax = f.va_nom * 1.5;
        let gmax = 2.0 * f.vg_nom.abs();
        let tol = 1e-4;
        for j in 0..=20 {
            let vg = -gmax * j as f32 / 20.0;
            let mut last = 0.0f32;
            for i in 0..=120 {
                let va = vmax * i as f32 / 120.0;
                let now = plate_current(f, va, vg);
                assert!(
                    now + tol * last.max(1e-3) >= last,
                    "{name}: Ia falls with Va at ({va}, {vg})"
                );
                last = now;
            }
        }
        for i in 0..=20 {
            let va = vmax * i as f32 / 20.0;
            let mut last = f32::INFINITY;
            for j in 0..=120 {
                let vg = -gmax * j as f32 / 120.0;
                let now = plate_current(f, va, vg);
                assert!(
                    now <= last + tol * now.max(1e-3),
                    "{name}: Ia rises as Vg falls at ({va}, {vg})"
                );
                last = now;
            }
        }
    }
}

#[test]
fn the_nominal_point_draws_a_sensible_current() {
    for (ty, name) in ALL {
        let f = ty.fit();
        let i_a = plate_current(f, f.va_nom, f.vg_nom);
        assert!(
            i_a > 0.0005 && i_a < 0.3,
            "{name}: Ia at the nominal point {i_a} A"
        );
    }
}

#[test]
fn the_choice_table_is_the_designs() {
    use TubeType::*;
    let c = |driver, output| TubeChoice { driver, output };
    let want: [[TubeChoice; 3]; 4] = [
        [
            c(T6N1P, Some(T6N6P)),
            c(T6922, Some(T6N6P)),
            c(T12AU7, Some(T6080)),
        ],
        [c(T6SN7, None), c(T6N1P, None), c(T12AU7, None)],
        [c(T300B, None), c(T2A3, None), c(EL34T, None)],
        [c(EL34T, None), c(KT88T, None), c(T6AS7, None)],
    ];
    assert_eq!(CHOICES, want);
}

#[test]
fn every_type_is_reachable_from_the_table_and_fit_returns_its_own_constants() {
    let mut seen = std::collections::BTreeSet::new();
    for row in CHOICES {
        for ch in row {
            seen.insert(format!("{:?}", ch.driver));
            if let Some(o) = ch.output {
                seen.insert(format!("{o:?}"));
            }
        }
    }
    assert_eq!(seen.len(), ALL.len());
    // Distinct types have distinct constants.
    for (i, (a, _)) in ALL.iter().enumerate() {
        for (b, _) in &ALL[i + 1..] {
            assert_ne!(a.fit(), b.fit());
        }
    }
}

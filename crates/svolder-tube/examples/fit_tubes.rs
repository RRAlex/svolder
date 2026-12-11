// SPDX-FileCopyrightText: 2026 the svolder authors
// SPDX-License-Identifier: GPL-3.0-or-later

//! Fits the Koren-form triode equation of each tube type to the datasheet rows in
//! `data/tubes.toml` and writes the constants as `src/tubes_fitted.rs` (or the path given as the
//! first argument).
//!
//! The fit is Levenberg-Marquardt over the logarithms of mu, ex, kg1 and kp and of kvb less one
//! (which keeps all five positive, kvb at least 1 V squared), from fixed start values with a fixed
//! iteration limit, so a rerun gives the same numbers. The residuals are dimensionless: the plate
//! current's error over the row's current plus 5 % of the type's largest row current, and the
//! relative errors of rp (the inverse slope with the plate voltage), gm (the slope with the grid
//! voltage) and mu (their ratio) at the rows that give them. The constants are rounded to six
//! significant digits before the error is measured, so the committed file and its recorded error
//! agree.

use std::fmt::Write as _;

use levenberg_marquardt::{LeastSquaresProblem, LevenbergMarquardt};
use nalgebra::{DMatrix, DVector, Dyn, storage::Owned};

const DATA: &str = include_str!("../data/tubes.toml");

/// The enum variant, the name in the data file, in the order of the enum.
const TYPES: [(&str, &str); 11] = [
    ("T6N1P", "6N1P"),
    ("T6N6P", "6N6P"),
    ("T6922", "6922"),
    ("T12AU7", "12AU7"),
    ("T6080", "6080"),
    ("T6SN7", "6SN7"),
    ("T300B", "300B"),
    ("T2A3", "2A3"),
    ("EL34T", "EL34T"),
    ("KT88T", "KT88T"),
    ("T6AS7", "6AS7"),
];

/// The step the slopes are taken over, in volts: the plate's for rp, the grid's for gm.
const H_VA: f64 = 0.1;
const H_VG: f64 = 0.02;
/// The step of the Jacobian's central differences, in the log-parameters.
const H_PARAM: f64 = 1e-6;
const PATIENCE: usize = 600;

#[derive(Default, Clone)]
struct Head {
    ty: String,
    mu_sheet: f64,
    va_nom: f64,
    vg_nom: f64,
}

#[derive(Default, Clone)]
struct Row {
    ty: String,
    va: f64,
    vg: f64,
    ia: f64,
    mu: Option<f64>,
    rp: Option<f64>,
    gm: Option<f64>,
    typical: bool,
}

fn parse() -> (Vec<Head>, Vec<Row>) {
    let (mut heads, mut rows) = (Vec::new(), Vec::new());
    let mut table = "";
    let (mut head, mut row) = (Head::default(), Row::default());
    let mut flush = |table: &str, head: &mut Head, row: &mut Row| match table {
        "tube" => heads.push(std::mem::take(head)),
        "row" => rows.push(std::mem::take(row)),
        _ => {}
    };
    for line in DATA.lines().map(str::trim) {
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
            ("tube", "va_nom") => head.va_nom = num(),
            ("tube", "vg_nom") => head.vg_nom = num(),
            ("row", "type") => row.ty = value.to_string(),
            ("row", "src") => row.typical = value == "typical operation",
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

/// The model: `p` = [mu, ex, kg1, kp, kvb]; the plate current in mA (the equation's amperes
/// times a thousand).
fn ia(p: &[f64; 5], va: f64, vg: f64) -> f64 {
    let [mu, ex, kg1, kp, kvb] = *p;
    if va <= 0.0 {
        return 0.0;
    }
    let x = kp * (1.0 / mu + vg / (kvb + va * va).sqrt());
    let soft = if x > 30.0 { x } else { x.exp().ln_1p() };
    2000.0 * (va / kp * soft).powf(ex) / kg1
}

/// The dimensionless residuals of every row of one type.
fn residuals(p: &[f64; 5], rows: &[Row]) -> Vec<f64> {
    let ia_max = rows.iter().map(|r| r.ia).fold(0.0, f64::max);
    let mut out = Vec::new();
    for r in rows {
        out.push((ia(p, r.va, r.vg) - r.ia) / (r.ia + 0.05 * ia_max));
        if let Some(rp) = r.rp {
            let slope = (ia(p, r.va + H_VA, r.vg) - ia(p, r.va - H_VA, r.vg)) / (2.0 * H_VA);
            out.push((1000.0 / slope - rp) / rp);
        }
        if let Some(gm) = r.gm {
            let slope = (ia(p, r.va, r.vg + H_VG) - ia(p, r.va, r.vg - H_VG)) / (2.0 * H_VG);
            out.push((slope - gm) / gm);
        }
        if let Some(mu) = r.mu {
            let by_grid = (ia(p, r.va, r.vg + H_VG) - ia(p, r.va, r.vg - H_VG)) / (2.0 * H_VG);
            let by_plate = (ia(p, r.va + H_VA, r.vg) - ia(p, r.va - H_VA, r.vg)) / (2.0 * H_VA);
            out.push((by_grid / by_plate - mu) / mu);
        }
    }
    out
}

fn from_log(x: &DVector<f64>) -> [f64; 5] {
    [
        x[0].exp(),
        x[1].exp(),
        x[2].exp(),
        x[3].exp(),
        1.0 + x[4].exp(),
    ]
}

struct Problem<'a> {
    x: DVector<f64>,
    rows: &'a [Row],
}

impl LeastSquaresProblem<f64, Dyn, Dyn> for Problem<'_> {
    type ParameterStorage = Owned<f64, Dyn>;
    type ResidualStorage = Owned<f64, Dyn>;
    type JacobianStorage = Owned<f64, Dyn, Dyn>;

    fn set_params(&mut self, x: &DVector<f64>) {
        self.x.copy_from(x);
    }

    fn params(&self) -> DVector<f64> {
        self.x.clone()
    }

    fn residuals(&self) -> Option<DVector<f64>> {
        let r = residuals(&from_log(&self.x), self.rows);
        r.iter()
            .all(|v| v.is_finite())
            .then(|| DVector::from_vec(r))
    }

    fn jacobian(&self) -> Option<DMatrix<f64>> {
        let n = residuals(&from_log(&self.x), self.rows).len();
        let mut j = DMatrix::zeros(n, 5);
        for c in 0..5 {
            let (mut up, mut down) = (self.x.clone(), self.x.clone());
            up[c] += H_PARAM;
            down[c] -= H_PARAM;
            let (a, b) = (
                residuals(&from_log(&up), self.rows),
                residuals(&from_log(&down), self.rows),
            );
            for i in 0..n {
                j[(i, c)] = (a[i] - b[i]) / (2.0 * H_PARAM);
            }
        }
        j.iter().all(|v| v.is_finite()).then_some(j)
    }
}

/// `x` rounded to six significant digits.
fn round6(x: f64) -> f64 {
    format!("{x:.5e}").parse().expect("a number")
}

fn rms_pct(p: &[f64; 5], rows: &[Row]) -> f64 {
    let r = residuals(p, rows);
    100.0 * (r.iter().map(|v| v * v).sum::<f64>() / r.len() as f64).sqrt()
}

/// The fixed starts the solver runs from: the knee softness as a multiple of mu, and kvb.
const KP_FACTORS: [f64; 3] = [1.0, 4.0, 16.0];
const KVB_STARTS: [f64; 3] = [30.0, 300.0, 3000.0];

fn fit(head: &Head, rows: &[Row]) -> ([f64; 5], f64) {
    let mu0 = head.mu_sheet;
    let ex0 = 1.4;
    // The current scale that puts the first sheet row on the start curve.
    let anchor = rows.iter().find(|r| r.typical).unwrap_or(&rows[0]);
    let mut best: Option<([f64; 5], f64)> = None;
    for kp_factor in KP_FACTORS {
        for kvb0 in KVB_STARTS {
            let kp0 = kp_factor * mu0;
            let x = kp0 * (1.0 / mu0 + anchor.vg / (kvb0 + anchor.va * anchor.va).sqrt());
            let e1 = anchor.va / kp0 * x.exp().ln_1p();
            let kg10 = 2000.0 * e1.powf(ex0) / anchor.ia;
            let x0 = DVector::from_vec(vec![
                mu0.ln(),
                ex0.ln(),
                kg10.ln(),
                kp0.ln(),
                (kvb0 - 1.0f64).ln(),
            ]);
            let (solved, _) = LevenbergMarquardt::new()
                .with_patience(PATIENCE)
                .with_tol(1e-13)
                .minimize(Problem { x: x0, rows });
            let p = from_log(&solved.x).map(round6);
            let rms = rms_pct(&p, rows);
            if rms.is_finite() && best.is_none_or(|(_, b)| rms < b) {
                best = Some((p, rms));
            }
        }
    }
    let (p, rms) = best.unwrap_or_else(|| panic!("{}: no start converged", head.ty));
    (p, round6(rms))
}

/// The numbers of a generated file, each with the constant and field it belongs to.
fn numbers(text: &str) -> Vec<(String, f64)> {
    let mut cur = String::new();
    let mut out = Vec::new();
    for line in text.lines() {
        let t = line.trim();
        if let Some(rest) = t.strip_prefix("pub const ") {
            cur = rest.split(':').next().unwrap_or("").to_string();
        } else if let Some(rest) = t.split("rms error ").nth(1) {
            let v = rest.trim_end_matches(" %.").parse().expect("a number");
            out.push((format!("{cur} rms_err_pct (header)"), v));
        } else if let Some((k, v)) = t.split_once(": ")
            && let Ok(v) = v.trim_end_matches(',').parse::<f64>()
        {
            out.push((format!("{cur} {k}"), v));
        }
    }
    out
}

/// Compares a fresh fit with the committed file by value: a constant may differ by 1e-4 relative,
/// an rms error by 0.01 absolute (another libm moves the last digits of a flat valley).
fn check(committed: &str, fresh: &str) -> bool {
    let (a, b) = (numbers(committed), numbers(fresh));
    if a.len() != b.len() || a.iter().zip(&b).any(|(x, y)| x.0 != y.0) {
        eprintln!("tube-fit-check: the layout of the file differs from a fresh fit");
        return false;
    }
    let mut ok = true;
    for ((name, old), (_, new)) in a.iter().zip(&b) {
        let bad = if name.contains("rms_err_pct") {
            (old - new).abs() > 0.01
        } else {
            (old - new).abs() > 1e-4 * old.abs().max(new.abs())
        };
        if bad {
            eprintln!("tube-fit-check: {name} moved: committed {old}, fresh {new}");
            ok = false;
        }
    }
    ok
}

fn main() {
    let mut args = std::env::args().skip(1);
    let first = args.next();
    let check_mode = first.as_deref() == Some("--check");
    let path = if check_mode { args.next() } else { first }
        .unwrap_or_else(|| format!("{}/src/tubes_fitted.rs", env!("CARGO_MANIFEST_DIR")));
    let (heads, rows) = parse();
    let mut out = String::new();
    out.push_str(
        "// SPDX-FileCopyrightText: 2026 the svolder authors\n\
         // SPDX-License-Identifier: GPL-3.0-or-later\n\n\
         // Generated by `make tube-fit` (crates/svolder-tube/examples/fit_tubes.rs) from\n\
         // data/tubes.toml: do not edit.\n\n\
         //! The fitted constants of each tube type.\n\n\
         use crate::tubes::Fit;\n",
    );
    println!("type     rows  rms %   mu sheet  mu fit   mu@nom  ex      kg1      kp       kvb");
    for (variant, name) in TYPES {
        let head = heads
            .iter()
            .find(|h| h.ty == name)
            .unwrap_or_else(|| panic!("no header for {name}"));
        let mine: Vec<Row> = rows.iter().filter(|r| r.ty == name).cloned().collect();
        let (p, rms) = fit(head, &mine);
        if std::env::var_os("FIT_VERBOSE").is_some() {
            for r in &mine {
                let model = ia(&p, r.va, r.vg);
                println!(
                    "    Va {:>6} Vg {:>6} Ia sheet {:>7} fit {model:>8.3}",
                    r.va, r.vg, r.ia
                );
            }
        }
        let local_mu = (ia(&p, head.va_nom, head.vg_nom + H_VG)
            - ia(&p, head.va_nom, head.vg_nom - H_VG))
            / (ia(&p, head.va_nom + H_VA, head.vg_nom) - ia(&p, head.va_nom - H_VA, head.vg_nom))
            * H_VA
            / H_VG;
        println!(
            "{name:<8} {:>4} {rms:>6.2}  {:>8}  {:>7.3}  {local_mu:>6.2}  {:>5.3}  {:>7.1}  {:>7.2}  {:>7.1}",
            mine.len(),
            head.mu_sheet,
            p[0],
            p[1],
            p[2],
            p[3],
            p[4]
        );
        let [mu, ex, kg1, kp, kvb] = p;
        write!(
            out,
            "\n/// {name}: fitted to {} datasheet rows, rms error {rms:?} %.\n\
             pub const {variant}: Fit = Fit {{\n    mu: {mu:?},\n    ex: {ex:?},\n    kg1: {kg1:?},\n    kp: {kp:?},\n    kvb: {kvb:?},\n    va_nom: {:?},\n    vg_nom: {:?},\n    rms_err_pct: {rms:?},\n}};\n",
            mine.len(),
            head.va_nom,
            head.vg_nom
        )
        .unwrap();
    }
    if check_mode {
        let committed =
            std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("read {path}: {e}"));
        if !check(&committed, &out) {
            std::process::exit(1);
        }
        println!("tube-fit-check: {path} matches a fresh fit within tolerance");
        return;
    }
    std::fs::write(&path, out).unwrap_or_else(|e| panic!("write {path}: {e}"));
}
